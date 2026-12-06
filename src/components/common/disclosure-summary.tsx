import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export function DisclosureSummary({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <summary className={`flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden ${className}`}>
    <span className="min-w-0">{children}</span>
    <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
  </summary>;
}
