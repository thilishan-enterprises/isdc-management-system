import { Suspense } from "react";
import { connection } from "next/server";
import { requireUser } from "@/lib/auth-guards";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { CommissionWorkbookForm } from "./workbook-form";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function WorkbookPage() {
  return <Suspense fallback={<p role="status">Loading commission workbook…</p>}><Workbook /></Suspense>;
}

async function Workbook() {
  await connection();
  await requireUser();
  return <section className="w-full min-w-0 space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="font-semibold">Update catalogue commissions</h2><p className="text-sm text-muted-foreground">Upload, validate and confirm commission-only changes.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <Link className={buttonVariants({ size: "sm", variant: "outline" })} href="/sales/product-commissions/workbook/history">Workbook history</Link>
        <HeaderBackLink href="/sales/product-commissions">Product Commissions</HeaderBackLink>
      </div>
    </header>
    <CommissionWorkbookForm />
  </section>;
}
