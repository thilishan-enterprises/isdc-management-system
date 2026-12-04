"use client";

import type { ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";

export function ToolbarFilterPopover({ active, children }: { active: number; children: ReactNode }) {
  return <Popover>
    <PopoverTrigger render={<Button type="button" variant="outline" size="sm">
      <SlidersHorizontal aria-hidden="true" /> Filters{active ? ` (${active})` : ""}
    </Button>} />
    <PopoverContent align="end" className="w-64 max-w-[calc(100vw-2rem)]">
      <PopoverTitle>Advanced filters</PopoverTitle>
      {children}
    </PopoverContent>
  </Popover>;
}
