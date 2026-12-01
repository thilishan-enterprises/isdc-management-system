import { Suspense } from "react";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { connection } from "next/server";
import { PageHeader } from "@/components/layout/page-header";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { buttonVariants } from "@/components/ui/button";
import { requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { collectionDay } from "@/lib/collection-money";
import { CollectionForm } from "../collection-form";

export default function BatchCollectionPage() {
  return <Suspense fallback={<div role="status">Loading batch collection…</div>}><BatchWorkspace /></Suspense>;
}

async function BatchWorkspace() {
  await connection();
  await requireUser();
  const collectors = await prisma.employee.findMany({
    where: { isActive: true }, orderBy: [{ fullName: "asc" }, { id: "asc" }], select: { id: true, fullName: true },
  });
  return <PageWorkspace scrollMode="shell" header={<PageHeader title="Batch Collection" compact actions={
    <UnsavedChangesLink href="/collections" className={buttonVariants({ variant: "outline" })}>Back to Collections</UnsavedChangesLink>
  } />}>
    <CollectionForm today={collectionDay()} collectors={collectors} batch />
  </PageWorkspace>;
}
