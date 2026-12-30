"use client";

import { useState, type ReactNode } from "react";
import { ChartNoAxesColumnIncreasing, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type PageStatsProps = {
  children?: ReactNode;
  defaultVisible?: boolean;
  showToggle?: boolean;
  columns?: 2 | 3 | 4;
  mobileColumns?: 1 | 2;
  visible?: boolean;
  onVisibleChange?: (visible: boolean) => void;
  togglePlacement?: "row" | "overlay";
  toggleIcon?: ReactNode;
  togglePosition?: "top-right" | "bottom-right";
};

export function PageStatsToolbarToggle({ visible, onVisibleChange, size = "icon-sm" }: {
  visible: boolean;
  onVisibleChange: (visible: boolean) => void;
  size?: "icon-sm" | "icon-lg";
}) {
  const label = visible ? "Hide statistics" : "Show statistics";
  return (
    <Tooltip>
      <TooltipTrigger render={
        <Button type="button" variant="outline" size={size} aria-label={label}
          aria-expanded={visible} onClick={() => onVisibleChange(!visible)} />
      }>
        <ChartNoAxesColumnIncreasing className="size-4" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function PageStats({
  children,
  defaultVisible = true,
  showToggle = true,
  columns = 4,
  mobileColumns = 1,
  visible: controlledVisible,
  onVisibleChange,
  togglePlacement = "row",
  toggleIcon,
  togglePosition = "top-right",
}: PageStatsProps) {
  const [internalVisible, setInternalVisible] = useState(defaultVisible);
  const visible = controlledVisible ?? internalVisible;

  function setVisible(next: boolean) {
    if (controlledVisible === undefined) setInternalVisible(next);
    onVisibleChange?.(next);
  }

  if (!children || (!visible && !showToggle)) return null;

  const gridColumns = {
    2: "sm:grid-cols-2",
    3: "sm:grid-cols-2 xl:grid-cols-3",
    4: "sm:grid-cols-2 xl:grid-cols-4",
  };

  return (
    <section className="relative space-y-1.5">
      {showToggle && togglePlacement === "row" && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setVisible(!visible)}
            aria-label={visible ? "Hide summary cards" : "Show summary cards"}
            aria-expanded={visible}
            title={visible ? "Hide summary cards" : "Show summary cards"}
            className="inline-flex size-6 items-center justify-center rounded-md border border-border/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
          >
            {visible ? (
              <ChevronUp className="size-3.5" />
            ) : (
              <ChevronDown className="size-3.5" />
            )}
          </button>
        </div>
      )}

      {visible && (
        <div
          className={`grid gap-3 ${mobileColumns === 2 ? "grid-cols-2" : ""} ${gridColumns[columns]} ${togglePlacement === "overlay" && togglePosition === "bottom-right" ? "[&>*:last-child]:pr-12" : ""}`}
        >
          {children}
        </div>
      )}
      {showToggle && togglePlacement === "overlay" && visible && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                className={`absolute right-2 z-10 bg-background/90 shadow-sm ${togglePosition === "bottom-right" ? "bottom-2" : "top-2"}`}
                aria-label="Hide statistics"
                onClick={() => setVisible(false)}
              />
            }
          >
            {toggleIcon ?? <ChevronUp className="size-3.5" />}
          </TooltipTrigger>
          <TooltipContent>Hide statistics</TooltipContent>
        </Tooltip>
      )}
    </section>
  );
}
