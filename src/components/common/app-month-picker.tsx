"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { AppSelect } from "@/components/common/app-select";

function parts(value: string) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (!match) return { year: new Date().getFullYear(), month: new Date().getMonth() + 1 };
  return { year: Number(match[1]), month: Number(match[2]) };
}

export function AppMonthPicker({ value, param = "month", label = "Period" }: { value: string; param?: string; label?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { year, month } = parts(value);
  const monthOptions = Array.from({ length: 12 }, (_, index) => ({ value: String(index + 1), label: new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, index, 1))) }));
  const yearOptions = Array.from({ length: 21 }, (_, index) => year - 10 + index).map(value => ({ value: String(value), label: String(value) }));
  function navigate(next: string) {
    const params = new URLSearchParams(search.toString());
    params.set(param, next);
    params.delete("page");
    router.push(`${pathname}?${params}`, { scroll: false });
  }
  function offset(amount: number) {
    const date = new Date(Date.UTC(year, month - 1 + amount, 1));
    navigate(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return <div className="flex h-9 items-center rounded-lg border border-input bg-background" aria-label={label}>
    <span className="sr-only">{label}</span>
    <button type="button" className="inline-flex size-8 items-center justify-center rounded-l-lg text-muted-foreground hover:bg-muted" aria-label="Previous month" onClick={() => offset(-1)}><ChevronLeft className="size-4" /></button>
    <span className="sr-only">{label}</span>
    <CalendarDays className="ms-1 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    <AppSelect ariaLabel={`${label} month`} value={String(month)} onValueChange={next => navigate(`${year}-${String(Number(next)).padStart(2, "0")}`)} options={monthOptions} className="h-7 w-[4.7rem] border-0 bg-transparent px-1 text-center text-xs shadow-none hover:bg-muted/70" />
    <AppSelect ariaLabel={`${label} year`} value={String(year)} onValueChange={next => navigate(`${next}-${String(month).padStart(2, "0")}`)} options={yearOptions} className="h-7 w-[4.5rem] border-0 bg-transparent px-1 text-center text-xs tabular-nums shadow-none hover:bg-muted/70" />
    <button type="button" className="inline-flex size-8 items-center justify-center rounded-r-lg text-muted-foreground hover:bg-muted" aria-label="Next month" onClick={() => offset(1)}><ChevronRight className="size-4" /></button>
  </div>;
}
