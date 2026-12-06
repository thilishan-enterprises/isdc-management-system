import { Suspense } from "react";
import { connection } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { directoryLinks, directoryWindow } from "@/lib/directory-pagination";
import { DirectoryContent } from "@/components/layout/page-workspace";
import { DataTable } from "@/components/common/data-table";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { CommissionEditor } from "./commission-editor";
import Link from "next/link";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { buttonVariants } from "@/components/ui/button";

const path = "/sales/product-commissions";
type Props = { searchParams: Promise<{ q?: string; page?: string; size?: string }> };

export default function ProductCommissionsPage(props: Props) {
  return <Suspense fallback={<p role="status">Loading product commissions…</p>}>
    <ProductCommissions {...props} />
  </Suspense>;
}

async function ProductCommissions({ searchParams }: Props) {
  await connection();
  await requireUser();
  const params = await searchParams;
  const name = { contains: typeof params.q === "string" ? params.q.slice(0, 140) : "", mode: "insensitive" as const };
  const where: Prisma.ProductWhereInput = { OR: [{ name }, { productBrands: { some: { brand: { name } } } }] };
  const window = directoryWindow(params, await prisma.product.count({ where }));
  const products = await prisma.product.findMany({
    where, skip: window.skip, take: window.take, orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, salesCommission: true, updatedAt: true,
      productBrands: { orderBy: { brand: { name: "asc" } }, select: {
        id: true, salesCommission: true, updatedAt: true, brand: { select: { name: true } },
      } } },
  });
  return <DirectoryContent>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="font-semibold">Product Commissions</h2><p className="text-sm text-muted-foreground">Maintain fixed sales commissions for future postings.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <Link className={buttonVariants({ size: "sm" })} href="/sales/product-commissions/workbook">Update from Excel</Link>
        <HeaderBackLink href="/sales/employee-commissions">Commissions</HeaderBackLink>
      </div>
    </header>
    <DataTableToolbar standalone searchPlaceholder="Search product or brand" />
    <DataTable {...window} {...directoryLinks(path, params)} fillHeight
      columns={[{ key: "product", header: "Product" }, { key: "commission", header: "Commission per unit" }]}
      rows={products.map(product => {
        const identities = product.productBrands.length
          ? product.productBrands.map(variant => ({ ...variant, variantId: variant.id, label: variant.brand.name }))
          : [{ ...product, variantId: "", label: "Unbranded" }];
        return { id: product.id, cells: {
          product: product.name,
          commission: <ul className="space-y-1">{identities.map(item => <li key={item.id}>
            <CommissionEditor productId={product.id} variantId={item.variantId} label={item.label}
              value={item.salesCommission?.toFixed(2) ?? ""} version={item.updatedAt.toISOString()} />
          </li>)}</ul>,
        } };
      })} />
  </DirectoryContent>;
}
