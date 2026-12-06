import { Skeleton } from "@/components/ui/skeleton";

export function EmployeeLoading({ label, compact = false }: { label: string; compact?: boolean }) {
  return (
    <div role="status" aria-label={label} className="space-y-3">
      <Skeleton className="h-12 w-full" />
      <Skeleton className={compact ? "h-64 w-full" : "h-20 w-full"} />
      {!compact && <Skeleton className="h-64 w-full" />}
    </div>
  );
}
