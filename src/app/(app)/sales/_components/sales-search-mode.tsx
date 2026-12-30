"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppSelect } from "@/components/common/app-select";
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

  return <AppSelect
    ariaLabel="Search sales by"
    value={mode}
    onValueChange={changeMode}
    options={[{ value: "bill", label: "Bill No." }, { value: "customer", label: "Customer" }]}
    className="h-9 w-[6.5rem] shrink-0 rounded-none border-0 border-r border-input bg-muted/30 px-2.5 text-xs shadow-none hover:bg-muted/40"
  />;
}
