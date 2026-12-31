import { Suspense } from "react";
import { connection } from "next/server";
import { AppHeaderDetails } from "@/components/layout/app-header-details";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { collectionDay } from "@/lib/collection-money";
import { operationalEmployeeOptions } from "@/lib/employee-dates";
import { CollectionForm } from "../collection-form";
import { collectionReturnTo } from "../collection-navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { CollectionTabs } from "../collection-tabs";

type Props = { searchParams: Promise<{ returnTo?: string | string[] }> };
export default function BatchCollectionPage(props: Props) {
  return <Suspense fallback={<div role="status" aria-label="Loading batch collection"><Skeleton className="h-48" /></div>}><BatchWorkspace {...props} /></Suspense>;
}

async function BatchWorkspace({ searchParams }: Props) {
  await connection();
  await requireUser();
  const back = collectionReturnTo((await searchParams).returnTo);
  const [collectors, settings] = await Promise.all([
    prisma.employee.findMany({
      where: { isActive: true },
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      select: { id: true, fullName: true, resignationDate: true },
    }),
    prisma.employeeCommissionSettings.findUniqueOrThrow({
      where: { id: 1 },
      select: { collectionRate: true, driverDailyAmount: true, version: true },
    }),
  ]);
  const view = new URL(back, "http://localhost").searchParams.get("view") ?? "overview";
  return <><AppHeaderDetails title="Batch Collection" /><PageWorkspace scrollMode="content" header={<CollectionTabs view={view} />}>
    <CollectionForm today={collectionDay()} collectors={operationalEmployeeOptions(collectors, collectionDay())}
      commissionRate={settings.collectionRate.toFixed(2)} currentDriverRate={settings.driverDailyAmount.toFixed(2)}
      settingsVersion={settings.version} returnHref={back} batch />
  </PageWorkspace></>;
}
