import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ArrowLeft } from "lucide-react";
import { Prisma } from "@/generated/prisma/client";
import { requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { Button } from "@/components/ui/button";
import { SaleEditForm } from "../../_components/sale-edit-form";

type EditSalePageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
};

function safeReturnTo(value: string | string[] | undefined) {
  if (typeof value !== "string") return "/sales";
  return value === "/sales" || value.startsWith("/sales?") ? value : "/sales";
}

function EditSaleFallback() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4" role="status">
      <div className="h-20 animate-pulse rounded-xl bg-muted" />
      <div className="h-48 animate-pulse rounded-xl bg-muted" />
      <div className="h-72 animate-pulse rounded-xl bg-muted" />
      <span className="sr-only">Loading sale information...</span>
    </div>
  );
}

export default function EditSalePage(props: EditSalePageProps) {
  return (
    <Suspense fallback={<EditSaleFallback />}>
      <EditSaleContent {...props} />
    </Suspense>
  );
}

async function EditSaleContent({ params, searchParams }: EditSalePageProps) {
  await connection();
  const session = await requireUser();
  const [{ id }, rawSearchParams] = await Promise.all([params, searchParams]);
  if (!id || id.length > 100) notFound();
  const returnTo = safeReturnTo(rawSearchParams.returnTo);

  const [sale, employees] = await Promise.all([
    prisma.sale.findUnique({
      where: { id },
      select: {
        id: true,
        billNumber: true,
        saleDate: true,
        totalAmount: true,
        advancePayment: true,
        status: true,
        notes: true,
        salesEmployeeId: true,
        salesEmployee: { select: { fullName: true, isActive: true } },
        updatedAt: true,
        customer: {
          select: {
            fullName: true,
            nic: true,
            mobile: true,
            additionalMobile: true,
            address: true,
            area: true,
            guarantorDetails: true,
          },
        },
        customerSnapshot: {
          select: {
            fullName: true,
            nic: true,
            mobile: true,
            additionalMobile: true,
            address: true,
            area: true,
            guarantorDetails: true,
          },
        },
        items: {
          where: { effective: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            productId: true,
            productBrandId: true,
            productName: true,
            quantity: true,
            unitPrice: true,
            lineTotal: true,
            productBrand: {
              select: { brand: { select: { name: true } } },
            },
          },
        },
        installments: {
          where: { scheduleCurrent: true },
          orderBy: [{ installmentNumber: "asc" }, { id: "asc" }],
          select: {
            id: true,
            installmentNumber: true,
            dueDate: true,
            scheduledAmount: true,
          },
        },
        payments: {
          orderBy: [
            { paymentDate: "desc" },
            { createdAt: "desc" },
            { id: "desc" },
          ],
          select: {
            id: true,
            paymentDate: true,
            amount: true,
            status: true,
            collectedBy: { select: { fullName: true } },
          },
        },
      },
    }),
    prisma.employee.findMany({
      where: { isActive: true },
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      select: { id: true, fullName: true },
    }),
  ]);

  if (!sale) notFound();
  if (sale.status !== "ACTIVE" && sale.status !== "PAID") {
    return (
      <div className="mx-auto w-full max-w-xl rounded-xl border border-border/70 bg-card p-6 shadow-sm">
        <h1 className="text-xl font-bold">Sale cannot be edited</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Cancelled and written-off sales are retained as immutable financial
          records.
        </p>
        <Button nativeButton={false} render={<Link href={returnTo} />} variant="outline" className="mt-5">
          <ArrowLeft className="size-4" />
          Back to Sales
        </Button>
      </div>
    );
  }

  const customer = sale.customerSnapshot ?? sale.customer;
  const postedPayments = sale.payments.reduce(
    (total, payment) =>
      payment.status === "POSTED" ? total.plus(payment.amount) : total,
    new Prisma.Decimal(0),
  );
  const outstanding = Prisma.Decimal.max(
    new Prisma.Decimal(0),
    sale.totalAmount.minus(sale.advancePayment).minus(postedPayments),
  );

  return (
    <SaleEditForm
      role={session.user.role === "ADMIN" ? "ADMIN" : "STAFF"}
      returnTo={returnTo}
      employees={employees}
      sale={{
        id: sale.id,
        billNumber: sale.billNumber,
        saleDate: sale.saleDate.toISOString(),
        status: sale.status,
        updatedAt: sale.updatedAt.toISOString(),
        notes: sale.notes ?? "",
        salesEmployeeId: sale.salesEmployeeId ?? "",
        salesEmployee: sale.salesEmployee,
        customerSnapshotAvailable: Boolean(sale.customerSnapshot),
        customer,
        totalAmount: sale.totalAmount.toFixed(2),
        advancePayment: sale.advancePayment.toFixed(2),
        outstandingAmount: outstanding.toFixed(2),
        items: sale.items.map((item) => ({
          id: item.id,
          productId: item.productId,
          productBrandId: item.productBrandId,
          productName: item.productName,
          brandName: item.productBrand?.brand.name ?? null,
          quantity: item.quantity,
          unitPrice: item.unitPrice.toFixed(2),
          lineTotal: item.lineTotal.toFixed(2),
        })),
        installments: sale.installments.map((installment) => ({
          id: installment.id,
          installmentNumber: installment.installmentNumber,
          dueDate: installment.dueDate.toISOString(),
          scheduledAmount: installment.scheduledAmount.toFixed(2),
        })),
        payments: sale.payments.map((payment) => ({
          id: payment.id,
          paymentDate: payment.paymentDate.toISOString(),
          amount: payment.amount.toFixed(2),
          status: payment.status,
          collectedBy: payment.collectedBy.fullName,
        })),
      }}
    />
  );
}
