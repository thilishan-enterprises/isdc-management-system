"use client";

import type { ReactNode } from "react";
import { BarChart3, Eye } from "lucide-react";
import { PageStats } from "@/components/common/page-stats";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSalesDirectoryPreferences } from "./sales-directory-preferences";

export function SalesStatistics({ children }: { children: ReactNode }) {
  const { statisticsVisible, setStatisticsVisible } =
    useSalesDirectoryPreferences();

  if (!statisticsVisible) return null;

  return (
    <PageStats
      columns={4}
      mobileColumns={2}
      visible={statisticsVisible}
      onVisibleChange={setStatisticsVisible}
      showToggle
      togglePlacement="overlay"
      togglePosition="bottom-right"
      toggleIcon={<Eye className="size-3.5" />}
    >
      {children}
    </PageStats>
  );
}

export function ShowSalesStatisticsButton() {
  const { statisticsVisible, setStatisticsVisible } =
    useSalesDirectoryPreferences();

  if (statisticsVisible) return null;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon-lg"
            aria-label="Show statistics"
            onClick={() => setStatisticsVisible(true)}
          />
        }
      >
        <BarChart3 className="size-4" />
      </TooltipTrigger>
      <TooltipContent>Show statistics</TooltipContent>
    </Tooltip>
  );
}
