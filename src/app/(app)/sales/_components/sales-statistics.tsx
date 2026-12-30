"use client";

import type { ReactNode } from "react";
import { Download } from "lucide-react";
import { PageStats, PageStatsToolbarToggle } from "@/components/common/page-stats";
import { useOptionalSalesSelection } from "./sales-selection-provider";
import { SalesColumnSelector } from "./sales-column-selector";
import { useSalesDirectoryPreferences } from "./sales-directory-preferences";

export function SalesStatistics({ children }: { children: ReactNode }) {
  const { statisticsVisible } = useSalesDirectoryPreferences();

  if (!statisticsVisible) return null;

  return (
    <PageStats columns={4} mobileColumns={2} visible={statisticsVisible} showToggle={false}>
      {children}
    </PageStats>
  );
}

export function SalesStatisticsToggle() {
  const { statisticsVisible, setStatisticsVisible } =
    useSalesDirectoryPreferences();

  return <PageStatsToolbarToggle visible={statisticsVisible} onVisibleChange={setStatisticsVisible} size="icon-lg" />;
}

export function SalesToolbarActions({ exportHref }: { exportHref: string }) {
  const selection = useOptionalSalesSelection();
  return <>
    <SalesColumnSelector />
    {!selection?.selectedIds.length && <a href={exportHref} download className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg border border-input bg-background px-3.5 text-sm font-medium transition-colors hover:bg-muted"><Download className="size-4" />Export</a>}
    <SalesStatisticsToggle />
  </>;
}
