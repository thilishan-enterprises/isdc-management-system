import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@/generated/prisma/client";

test("sales CSV uses snapshots and accurate posted financial totals", async () => {
  process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/sales_test";
  const { salesExportCsv } = await import("@/lib/sales-export");
  const date = new Date("2026-01-15T00:00:00.000Z");
  const csv = salesExportCsv([
    {
      id: "sale-1",
      billNumber: "0042",
      saleDate: date,
      totalAmount: new Prisma.Decimal("100.00"),
      advancePayment: new Prisma.Decimal("20.00"),
      status: "ACTIVE",
      createdAt: date,
      updatedAt: date,
      customer: { fullName: "Current Name", nic: "123", mobile: "070", additionalMobile: null, address: "Current", area: null },
      customerSnapshot: { fullName: "Sale-time Name", nic: "456", mobile: "071", additionalMobile: null, address: "Historic", area: "North" },
      salesEmployee: { fullName: "Sales Person" },
      items: [
        { productId: "product-1", productName: "Product", quantity: 2, productBrand: { brand: { name: "Brand" } } },
        { productId: "product-1", productName: "Product", quantity: 1, productBrand: { brand: { name: "Brand" } } },
        { productId: "product-2", productName: "Another product", quantity: 3, productBrand: null },
      ],
      installments: [{ dueDate: date, scheduledAmount: new Prisma.Decimal("80.00"), allocations: [{ amount: new Prisma.Decimal("30.00") }] }],
      payments: [{ amount: new Prisma.Decimal("30.00"), paymentDate: date, collectedBy: { fullName: "Collector" } }],
    },
  ] as never);
  assert.match(csv, /"0042","Sale-time Name","456","071"/);
  assert.match(csv, /"20\.00","30\.00","50\.00","50\.00","50\.0%"/);
  assert.match(csv, /"Product, Another product","Brand"/);
  assert.match(csv, /"Products","Total Quantity"/);
  assert.match(csv, /"Sales Person","2","6"/);
});
