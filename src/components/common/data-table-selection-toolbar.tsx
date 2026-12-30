"use client";

import type { ReactNode } from "react";
import { Download, X } from "lucide-react";

export const selectionActionClass = "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-background px-3 text-xs font-medium transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-3.5";

export type DataTableSelectionAction = {
  key: string;
  label: string;
  icon?: ReactNode;
  variant?: "default" | "destructive";
  tone?: "neutral" | "blue" | "green" | "amber" | "red";
  singleOnly?: boolean;
  onClick: (selectedIds: string[]) => void;
};

type Props = {
  // All selected record IDs across pages.
  selectedIds: string[];

  // Number of selected records visible on the current page.
  selectedOnPageCount?: number;

  actions?: DataTableSelectionAction[];
  canExport?: boolean;
  onExport?: () => void;
  onClear: () => void;
  children?: ReactNode;
  inline?: boolean;
};

export function DataTableSelectionToolbar({
  selectedIds,
  selectedOnPageCount,
  actions = [],
  canExport = false,
  onExport,
  onClear,
  children,
  inline = false,
}: Props) {
  const totalSelected = selectedIds.length;

  if (totalSelected === 0) return null;

  const hasPageCount =
    selectedOnPageCount !== undefined && selectedOnPageCount !== totalSelected;

  return (
    <div role="region" aria-label="Selected record actions" className={inline ? "flex flex-wrap items-center gap-1.5" : "flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-primary/5 px-4 py-2.5 sm:px-5"}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-semibold text-primary">
          {totalSelected.toLocaleString("en-LK")} selected
        </span>

        {hasPageCount && (
          <span className="text-[11px] text-muted-foreground">
            {selectedOnPageCount.toLocaleString("en-LK")} on this page
          </span>
        )}

        <button
          type="button"
          onClick={onClear}
          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Clear all selected records"
          title="Clear all selected records"
        >
          <X className="size-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {canExport && onExport && (
          <button
            type="button"
            onClick={onExport}
            className={selectionActionClass}
          >
            <Download className="size-3.5" />
            Export Selected
          </button>
        )}

        {children}

        {actions.map((action) => {
          const disabled = action.singleOnly && totalSelected !== 1;

          return (
            <button
              key={action.key}
              type="button"
              disabled={disabled}
              onClick={() => action.onClick(selectedIds)}
              className={[
                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                action.tone === "blue"
                  ? "border-blue-700/25 bg-blue-500/5 text-blue-800 hover:bg-blue-500/10 dark:border-blue-300/25 dark:text-blue-200"
                  : action.tone === "green"
                    ? "border-emerald-700/25 bg-emerald-500/5 text-emerald-800 hover:bg-emerald-500/10 dark:border-emerald-300/25 dark:text-emerald-200"
                    : action.tone === "amber"
                      ? "border-amber-700/25 bg-amber-500/5 text-amber-900 hover:bg-amber-500/10 dark:border-amber-300/25 dark:text-amber-200"
                      : action.tone === "red" || action.variant === "destructive"
                        ? "border-destructive/30 bg-destructive/5 text-destructive hover:bg-destructive/10"
                        : "border-input bg-background text-foreground hover:bg-muted",
              ].join(" ")}
            >
              {action.icon}
              {action.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
