"use client";

import { useState, type ReactNode } from "react";
import { ChartNoAxesColumnIncreasing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageStats } from "@/components/common/page-stats";

export function CollectionStats({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(true);
  if (!visible) return <div className="flex justify-end">
    <Button type="button" variant="outline" size="icon-sm" aria-label="Show statistics" title="Show statistics" onClick={() => setVisible(true)}>
      <ChartNoAxesColumnIncreasing className="size-4" />
    </Button>
  </div>;
  return <PageStats visible={visible} onVisibleChange={setVisible} togglePlacement="overlay" togglePosition="bottom-right">{children}</PageStats>;
}
