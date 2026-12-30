import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export const MAX_SALES_EXPORT_RECORDS = 5000;

function csvCell(value: string | number | null | undefined) {
  let text = String(value ?? "");
  if (/^\s*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function formatDate(value: Date | null | undefined) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(value);
}

function money(value: Prisma.Decimal) {
  return value.toFixed(2);
}

export async function findSalesForExport(where: Prisma.SaleWhereInput) {
  return prisma.sale.findMany({
    where,
    orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: MAX_SALES_EXPORT_RECORDS + 1,
    select: {
      id: true,
      billNumber: true,
      saleDate: true,
      totalAmount: true,
      advancePayment: true,
      status: true,
      collectionSuspendedAt: true,
      collectionRestrictionEvents: {
        where: { action: "WRITE_OFF" },
        take: 1,
        select: { writtenOffAmount: true },
      },
      cancellations: {
        where: {
          status: { in: ["REQUESTED", "APPROVED", "SETTLEMENT_PENDING"] },
        },
        take: 1,
        select: { id: true },
      },
      createdAt: true,
      updatedAt: true,
      customer: {
        select: {
          fullName: true,
          nic: true,
          mobile: true,
          additionalMobile: true,
          address: true,
          area: true,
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
        },
      },
      salesEmployee: { select: { fullName: true } },
      items: {
        where: { effective: true },
        select: {
          productId: true,
          productName: true,
          quantity: true,
          productBrand: { select: { brand: { select: { name: true } } } },
        },
      },
      installments: {
        where: { scheduleCurrent: true },
        orderBy: { installmentNumber: "asc" },
        select: {
          dueDate: true,
          scheduledAmount: true,
          allocations: {
            where: { payment: { status: "POSTED" } },
            select: { amount: true },
          },
        },
      },
      payments: {
        where: { status: "POSTED" },
        orderBy: [
          { paymentDate: "desc" },
          { createdAt: "desc" },
          { id: "desc" },
        ],
        select: {
          amount: true,
          paymentDate: true,
          collectedBy: { select: { fullName: true } },
        },
      },
    },
  });
}

export function salesExportCsv(
  sales: Awaited<ReturnType<typeof findSalesForExport>>,
) {
  const headers = [
    "Bill Number",
    "Customer Name",
    "NIC",
    "Primary Mobile",
    "Additional Mobile",
    "Address",
    "Collection Area",
    "Sale Date",
    "Salesman",
    "Products",
    "Total Quantity",
    "Product Names",
    "Brands",
    "Sale Total",
    "Advance Payment",
    "Posted Collections",
    "Total Received",
    "Outstanding Balance",
    "Payment Progress",
    "Installment Count",
    "First Due Date",
    "First Installment Amount",
    "Next Unpaid Due Date",
    "Final Due Date",
    "Final Installment Amount",
    "Payment Count",
    "Latest Payment Date",
    "Latest Payment Amount",
    "Last Collected By",
    "Sale Status",
    "Registered At",
    "Last Updated",
    "Collection Status",
    "Recorded Write-off Amount",
    "Collectible Balance",
  ];
  const rows = sales.map((sale) => {
    const customer = sale.customerSnapshot ?? sale.customer;
    const posted = sale.payments.reduce(
      (sum, payment) => sum.plus(payment.amount),
      new Prisma.Decimal(0),
    );
    const received = sale.advancePayment.plus(posted);
    const outstanding = Prisma.Decimal.max(
      new Prisma.Decimal(0),
      sale.totalAmount.minus(received),
    );
    const first = sale.installments[0];
    const final = sale.installments.at(-1);
    const nextUnpaid = sale.installments.find((installment) =>
      installment.allocations
        .reduce(
          (sum, allocation) => sum.plus(allocation.amount),
          new Prisma.Decimal(0),
        )
        .lt(installment.scheduledAmount),
    );
    const latest = sale.payments[0];
    const products = [...new Set(sale.items.map((item) => item.productName))];
    const brands = [
      ...new Set(
        sale.items
          .map((item) => item.productBrand?.brand.name)
          .filter((value): value is string => Boolean(value)),
      ),
    ];
    const progress = sale.totalAmount.isZero()
      ? 100
      : Prisma.Decimal.min(
          new Prisma.Decimal(100),
          received.div(sale.totalAmount).mul(100),
        ).toFixed(1);
    const suspended =
      sale.status === "ACTIVE" && Boolean(sale.collectionSuspendedAt);
    const writeOff = sale.collectionRestrictionEvents?.[0]?.writtenOffAmount;
    const unpaid = sale.installments.map((installment) =>
      installment.allocations.reduce(
        (amount, allocation) => amount.minus(allocation.amount),
        installment.scheduledAmount,
      ),
    );
    const canCollect =
      sale.status === "ACTIVE" &&
      !suspended &&
      !sale.cancellations?.length &&
      outstanding.gt(0) &&
      unpaid.every((amount) => amount.gte(0)) &&
      unpaid
        .reduce((sum, amount) => sum.plus(amount), new Prisma.Decimal(0))
        .eq(outstanding);
    return [
      sale.billNumber,
      customer.fullName,
      customer.nic,
      customer.mobile,
      customer.additionalMobile,
      customer.address,
      customer.area,
      formatDate(sale.saleDate),
      sale.salesEmployee?.fullName,
      new Set(sale.items.map((item) => item.productId)).size,
      sale.items.reduce((sum, item) => sum + item.quantity, 0),
      products.join(", "),
      brands.join(", "),
      money(sale.totalAmount),
      money(sale.advancePayment),
      money(posted),
      money(received),
      money(outstanding),
      `${progress}%`,
      sale.installments.length,
      formatDate(first?.dueDate),
      first ? money(first.scheduledAmount) : "",
      formatDate(nextUnpaid?.dueDate),
      formatDate(final?.dueDate),
      final ? money(final.scheduledAmount) : "",
      sale.payments.length,
      formatDate(latest?.paymentDate),
      latest ? money(latest.amount) : "",
      latest?.collectedBy.fullName,
      sale.status,
      formatDate(sale.createdAt),
      formatDate(sale.updatedAt),
      suspended
        ? "Collections Suspended"
        : sale.status === "WRITTEN_OFF"
          ? "Written Off"
          : canCollect
            ? "Open"
            : "Unavailable",
      writeOff ? money(writeOff) : "",
      canCollect ? money(outstanding) : "0.00",
    ];
  });
  return [
    headers.map(csvCell).join(","),
    ...rows.map((row) => row.map(csvCell).join(",")),
  ].join("\r\n");
}

export function csvDownload(csv: string, filename: string) {
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
