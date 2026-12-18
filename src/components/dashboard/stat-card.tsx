import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type StatCardProps = {
  title: string;
  value: string;
  valueClassName?: string;
  description?: string;
  descriptionTooltip?: string;
  icon: ReactNode;
  className?: string;
  tone?: "blue" | "violet" | "emerald" | "amber" | "rose" | "cyan" | "indigo" | "teal" | "slate";
};

const toneStyles = {
  blue: {
    icon: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
    accent: "bg-blue-500",
    background: "bg-blue-50/45 dark:bg-blue-950/15",
  },
  violet: {
    icon: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
    accent: "bg-violet-500",
    background: "bg-violet-50/45 dark:bg-violet-950/15",
  },
  emerald: {
    icon: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    accent: "bg-emerald-500",
    background: "bg-emerald-50/45 dark:bg-emerald-950/15",
  },
  amber: {
    icon: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    accent: "bg-amber-500",
    background: "bg-amber-50/45 dark:bg-amber-950/15",
  },
  rose: {
    icon: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
    accent: "bg-rose-500",
    background: "bg-rose-50/40 dark:bg-rose-950/15",
  },
  cyan: { icon: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300", accent: "bg-cyan-600", background: "bg-cyan-50/40 dark:bg-cyan-950/15" },
  indigo: { icon: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300", accent: "bg-indigo-600", background: "bg-indigo-50/40 dark:bg-indigo-950/15" },
  teal: { icon: "bg-teal-500/10 text-teal-700 dark:text-teal-300", accent: "bg-teal-600", background: "bg-teal-50/40 dark:bg-teal-950/15" },
  slate: { icon: "bg-orange-500/10 text-orange-700 dark:text-orange-300", accent: "bg-orange-500", background: "bg-orange-50/40 dark:bg-orange-950/15" },
};

export function StatCard({
  title,
  value,
  valueClassName,
  description,
  descriptionTooltip,
  icon,
  className,
  tone = "blue",
}: StatCardProps) {
  const styles = toneStyles[tone];

  return (
    <Card
      className={cn(
        "group relative h-full min-w-0 gap-0 overflow-hidden rounded-xl border-border/70 bg-card py-0 shadow-sm transition-shadow duration-200 hover:shadow-md",
        styles.background,
        className,
      )}
    >
      <div
        className={cn(
          "absolute inset-x-0 top-0 h-[3px]",
          styles.accent,
        )}
      />

      <CardContent className="flex h-full min-w-0 items-start justify-between gap-3 p-4 sm:p-4">
        <div className="flex min-h-[104px] min-w-0 flex-1 flex-col">
          <p className="line-clamp-1 min-h-5 pr-1 text-[13px] font-medium text-muted-foreground">
            {title}
          </p>

          <p className={cn("mt-2 min-h-7 truncate text-[clamp(1rem,1.7vw,1.6rem)] font-bold leading-tight tracking-tight tabular-nums text-foreground", valueClassName)} title={value}>
            {value}
          </p>

          {description ? (
            <p className="mt-auto h-4 min-h-4 truncate pt-0 text-xs leading-4 text-muted-foreground" title={descriptionTooltip ?? description}>
              {description}
            </p>
          ) : null}
        </div>

        <div
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-lg",
            styles.icon,
          )}
          aria-hidden="true"
        >
          {icon}
        </div>
      </CardContent>
    </Card>
  );
}
