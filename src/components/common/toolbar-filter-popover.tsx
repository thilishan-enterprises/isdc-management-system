"use client";

import type { ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";

export function ToolbarFilterPopover({ active, children, buttonClassName, open, onOpenChange }: {
  active: number;
  children: ReactNode;
  buttonClassName?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return <Popover open={open} onOpenChange={onOpenChange}>
    <PopoverTrigger render={<Button type="button" variant="outline" size="sm" className={buttonClassName}>
      <SlidersHorizontal aria-hidden="true" /> Filters{active ? ` (${active})` : ""}
    </Button>} />
    <PopoverContent align="end" className="w-72 max-w-[calc(100vw-2rem)]">
      <PopoverTitle>Advanced filters</PopoverTitle>
      {children}
    </PopoverContent>
  </Popover>;
}
