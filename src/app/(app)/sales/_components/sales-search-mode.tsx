"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { SalesSearchMode } from "../_lib/sales-search";

export function SalesSearchModeSelect({ mode }: { mode: SalesSearchMode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function changeMode(value: string) {
    const next = new URLSearchParams(searchParams.toString());
    if (value === "bill") next.set("searchMode", "bill");
    else next.delete("searchMode");
    next.delete("page");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  return <div role="group" aria-label="Search sales by" className="flex w-full shrink-0 items-center justify-center rounded-lg border border-input bg-muted/40 p-0.5 sm:w-auto">
    <button type="button" aria-pressed={mode === "bill"} onClick={() => changeMode("bill")} className={`h-8 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${mode === "bill" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Bill No.</button>
    <button type="button" aria-pressed={mode === "customer"} onClick={() => changeMode("customer")} className={`h-8 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${mode === "customer" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>Customer</button>
  </div>;
}
