import { Suspense } from "react";
import { connection } from "next/server";

import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth-guards";
import { operationalEmployeeOptions } from "@/lib/employee-dates";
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
    reset?: string;
  }>;
};

function PageFallback() {
  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-4" role="status">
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
  const params = await searchParams;
  const saleFormKey =
    params.created === "1" ? `created:${params.bill ?? ""}:${params.reset ?? ""}` : "new";
  const session = await requireUser();

  const [employees, recentSales, commission] = await Promise.all([
    prisma.employee.findMany({
      where: { isActive: true },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, resignationDate: true },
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
          where: { scheduleCurrent: true },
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
    prisma.employeeCommissionSettings.findUniqueOrThrow({ where: { id: 1 }, select: { driverDailyAmount: true } }),
  ]);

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
    <div className="mx-auto w-full max-w-[1360px] space-y-6">
      <RouteToast messages={saleToastMessages} />

      <SaleForm
        key={saleFormKey}
        employees={operationalEmployeeOptions(employees, getTodayInSriLanka())}
        canManageEmployees={session.user.role === "ADMIN"}
        today={getTodayInSriLanka()}
        currentDriverRate={commission.driverDailyAmount.toFixed(2)}
        actorId={session.user.id}
        registrationContextKey={saleFormKey}
      />

      <section aria-label="Recent sales" className="border-t border-border/70 pt-5">
        <Card className="overflow-hidden">
          <CardContent className="p-0">
            <RecentSalesTable sales={recentSaleRows} />
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

const saleToastMessages = {
  created: {
    type: "success",
    title: "Sale Registered Successfully",
    description: "Bill #{bill} has been registered successfully.",
    clearParams: ["bill"],
    duration: 6500,
    scrollToTop: true,
  },
} as const;
