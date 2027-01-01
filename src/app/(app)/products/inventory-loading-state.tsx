import { Skeleton } from "@/components/ui/skeleton";

export function InventoryLoadingState({
  label,
  form = false,
}: {
  label: string;
  form?: boolean;
}) {
  return (
    <div
      role="status"
      aria-label={`Loading ${label}`}
      aria-busy="true"
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      {form ? (
        <>
          <Skeleton className="h-7 w-56 max-w-full" />
          <Skeleton className="h-10 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
        </>
      ) : (
        <>
          <Skeleton className="h-10 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="min-h-56 w-full flex-1 rounded-xl" />
        </>
      )}
    </div>
  );
}
