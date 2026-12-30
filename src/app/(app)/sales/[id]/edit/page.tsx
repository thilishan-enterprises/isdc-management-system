import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ArrowLeft } from "lucide-react";
import { Prisma } from "@/generated/prisma/client";
import { requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { Button } from "@/components/ui/button";
import { AppHeaderDetails } from "@/components/layout/app-header-details";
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
    <div className="flex min-w-0 w-full flex-col gap-4" role="status" aria-label="Loading sale information">
      <div className="flex flex-col gap-3 rounded-xl bg-card py-3 text-sm ring-1 ring-foreground/10">
        <div className="flex items-center justify-between gap-3 border-b px-3 pb-3">
          <div className="h-4 w-52 animate-pulse rounded bg-muted" />
          <div className="h-9 w-28 animate-pulse rounded-lg bg-muted" />
        </div>
        <div className="grid gap-4 px-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => <div key={`customer-${index}`} className="space-y-1.5"><div className="h-4 w-24 animate-pulse rounded bg-muted" /><div className="h-9 animate-pulse rounded-lg bg-muted" /></div>)}
        </div>
      </div>
      <div className="flex flex-col gap-3 rounded-xl bg-card py-3 ring-1 ring-foreground/10">
        <div className="h-4 w-24 animate-pulse rounded bg-muted mx-3" />
        <div className="space-y-3 px-3">
          {Array.from({ length: 2 }, (_, index) => <div key={`product-${index}`} className="grid gap-3 rounded-lg border border-border/60 p-3 sm:grid-cols-2 xl:grid-cols-5">{Array.from({ length: 5 }, (_, field) => <div key={`product-${index}-${field}`} className="space-y-1.5"><div className="h-4 w-20 animate-pulse rounded bg-muted" /><div className="h-9 animate-pulse rounded-lg bg-muted" /></div>)}</div>)}
        </div>
      </div>
      {[
        { key: "payment-plan", fields: 3 },
        { key: "sale-details", fields: 3 },
        { key: "payments", fields: 3 },
        { key: "additional", fields: 2 },
        { key: "summary", fields: 4 },
      ].map(section => <div key={section.key} className="flex flex-col gap-3 rounded-xl bg-card py-3 ring-1 ring-foreground/10">
        <div className="h-4 w-40 animate-pulse rounded bg-muted mx-3" />
        <div className="grid gap-4 px-3 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: section.fields }, (_, index) => <div key={`${section.key}-${index}`} className="space-y-1.5"><div className="h-4 w-24 animate-pulse rounded bg-muted" /><div className="h-9 animate-pulse rounded-lg bg-muted" /></div>)}</div>
      </div>)}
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

  const [sale, employees, vehicles, saleVehicleRows] = await Promise.all([
    prisma.sale.findUnique({
      where: { id },
      select: {
        id: true,
        billNumber: true,
        saleDate: true,
        totalAmount: true,
        advancePayment: true,
        status: true,
        customerId: true,
        notes: true,
        salesEmployeeId: true,
        salesEmployee: { select: { fullName: true, isActive: true } },
        updatedAt: true,
        customer: {
          select: {
            id: true,
            fullName: true,
            nic: true,
            mobile: true,
            additionalMobile: true,
            address: true,
            updatedAt: true,
            area: true,
            guarantorDetails: true,
          },
        },
        customerSnapshot: {
          select: {
            id: true,
            saleId: true,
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
            product: { select: { categoryId: true, category: { select: { name: true } } } },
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
            updatedAt: true,
            collectedById: true,
            method: true,
            notes: true,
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
    prisma.vehicle.findMany({ where: { isActive: true }, orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, name: true, registrationNumber: true } }),
    prisma.$queryRaw<Array<{ id: string; vehicleId: string; active: boolean; version: number; name: string; registrationNumber: string; hasLinkedDriverDay: boolean }>>`
      SELECT association.id, association."vehicleId", association.active, association.version, vehicle.name, vehicle."registrationNumber",
        COALESCE((SELECT event."newDriverLinkageState"='LINKED'::"SaleVehicleDriverLinkageState"
          FROM "SaleVehicleEvent" event WHERE event."saleVehicleId"=association.id ORDER BY event.sequence DESC LIMIT 1), FALSE) AS "hasLinkedDriverDay"
      FROM "SaleVehicle" association JOIN "Vehicle" vehicle ON vehicle.id=association."vehicleId"
      WHERE association."saleId"=${id}
    `,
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
    <>
    <AppHeaderDetails title="Edit Sale" subtitle={`Bill ${sale.billNumber}`} />
    <SaleEditForm
      role={session.user.role === "ADMIN" ? "ADMIN" : "STAFF"}
      returnTo={returnTo}
      writesEnabled={process.env.SALE_EDIT_WRITES_ENABLED === "true"}
      vehicleWritesEnabled={process.env.SALE_VEHICLE_WRITES_ENABLED === "true"}
      employees={employees}
      vehicles={vehicles}
      sale={{
        id: sale.id,
        billNumber: sale.billNumber,
        saleDate: sale.saleDate.toISOString(),
        status: sale.status,
        updatedAt: sale.updatedAt.toISOString(),
        notes: sale.notes ?? "",
        salesEmployeeId: sale.salesEmployeeId ?? "",
        salesEmployee: sale.salesEmployee,
        saleVehicle: saleVehicleRows[0] ? { id: saleVehicleRows[0].id, vehicleId: saleVehicleRows[0].vehicleId, active: saleVehicleRows[0].active, version: saleVehicleRows[0].version,
          hasLinkedDriverDay: saleVehicleRows[0].hasLinkedDriverDay,
          label: `${saleVehicleRows[0].name} · ${saleVehicleRows[0].registrationNumber}` } : null,
        customerSnapshotAvailable: Boolean(sale.customerSnapshot),
        customerId: sale.customerId,
        customerUpdatedAt: sale.customer.updatedAt.toISOString(),
        customer,
        totalAmount: sale.totalAmount.toFixed(2),
        advancePayment: sale.advancePayment.toFixed(2),
        postedPayments: postedPayments.toFixed(2),
        outstandingAmount: outstanding.toFixed(2),
        items: sale.items.map((item) => ({
          id: item.id,
          productId: item.productId,
          productBrandId: item.productBrandId,
          productName: item.productName,
          categoryId: item.product.categoryId,
          categoryName: item.product.category?.name ?? "",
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
          collector: payment.collectedBy?.fullName ?? null,
          collectorEmployeeId: payment.collectedById,
          method: payment.method,
          notes: payment.notes ?? "",
          updatedAt: payment.updatedAt.toISOString(),
        })),
      }}
    />
    </>
  );
}
