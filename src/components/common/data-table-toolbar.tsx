"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppSelect } from "@/components/common/app-select";
import { AppSearchSelect } from "@/components/common/app-search-select";
import { DataTableDateRangeFilter } from "@/components/common/data-table-date-range-filter";
import { ToolbarFilterPopover } from "@/components/common/toolbar-filter-popover";
import { Search, X } from "lucide-react";
import { useOptionalRecordSelection } from "./record-selection-provider";
import { useOptionalSalesSelection } from "@/app/(app)/sales/_components/sales-selection-provider";

export type DataTableFilterOption = {
  label: string;
  value: string;
};

export type DataTableFilter = {
  name: string;
  label: string;
  options: DataTableFilterOption[];
  value?: string;
  placeholder?: string;
  className?: string;
  searchable?: boolean;
  advanced?: boolean;
};

type DataTableToolbarProps = {
  searchPlaceholder?: string;
  fullWidthMobileSearch?: boolean;
  compactFiltersOnMobile?: boolean;
  filters?: DataTableFilter[];
  debounceMs?: number;
  actions?: ReactNode;
  standalone?: boolean;
  searchable?: boolean;
  leading?: ReactNode;
  searchLeading?: ReactNode;
  unselectedActions?: ReactNode;
  actionSelectionScope?: "customers" | "sales";
  clearFilterKeys?: string[];
  advancedFiltersPlacement?: "actions" | "leading";
  dateRangeFilter?: {
    label: string;
    startName: string;
    endName: string;
  };
};

export function DataTableToolbar({
  searchPlaceholder = "Search records...",
  fullWidthMobileSearch = false,
  compactFiltersOnMobile = false,
  filters = [],
  debounceMs = 300,
  actions,
  standalone = false,
  searchable = true,
  leading,
  searchLeading,
  unselectedActions,
  actionSelectionScope,
  clearFilterKeys,
  advancedFiltersPlacement = "actions",
  dateRangeFilter,
}: DataTableToolbarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const records = useOptionalRecordSelection();
  const sales = useOptionalSalesSelection();
  const selectedCount = actionSelectionScope === "customers" ? records?.selectedIds.length :
    actionSelectionScope === "sales" ? sales?.selectedIds.length : undefined;
  const normalActions = selectedCount ? null : unselectedActions;

  const urlQuery = searchParams.get("q") ?? "";
  const currentParams = searchParams.toString();

  const [draftQuery, setDraftQuery] = useState(urlQuery);

  // Track the latest intended URL, including pending navigation.
  const latestParamsRef = useRef(currentParams);

  // Keep the latest search text available to event handlers.
  const queryRef = useRef(draftQuery);

  // Prevent an older URL response from replacing a newer search.
  const pendingQueryRef = useRef<string | null>(null);

  // Synchronize refs after rendering.
  useEffect(() => {
    const pendingQuery = pendingQueryRef.current;

    if (pendingQuery !== null) {
      if (urlQuery !== pendingQuery) {
        return;
      }

      pendingQueryRef.current = null;
    }

    latestParamsRef.current = currentParams;
    queryRef.current = urlQuery;
  }, [currentParams, urlQuery]);

  const navigate = useCallback(
    (updates: Record<string, string>) => {
      const params = new URLSearchParams(latestParamsRef.current);

      for (const [key, value] of Object.entries(updates)) {
        const trimmedValue = value.trim();

        if (trimmedValue) {
          params.set(key, trimmedValue);
        } else {
          params.delete(key);
        }
      }

      // New search/filter starts at page 1.
      params.delete("page");

      // Remove previous registration notifications.
      params.delete("created");
      params.delete("error");

      const nextQuery = params.toString();

      latestParamsRef.current = nextQuery;

      const nextUrl = nextQuery ? `${pathname}?${nextQuery}` : pathname;

      router.replace(nextUrl, {
        scroll: false,
      });
    },
    [pathname, router],
  );

  const updateSearch = useCallback(
    (value: string) => {
      queryRef.current = value;
      pendingQueryRef.current = value;

      navigate({
        q: value,
      });
    },
    [navigate],
  );

  // Debounced search, without synchronous setState in an effect.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (draftQuery !== urlQuery) {
        updateSearch(draftQuery);
      }
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [draftQuery, urlQuery, debounceMs, updateSearch]);

  const hasSearch = draftQuery.trim().length > 0;

  const hasFilters = filters.some(
    (filter) => (searchParams.get(filter.name) ?? "").length > 0,
  );
  const hasDateFilter = Boolean(
    dateRangeFilter &&
      (searchParams.get(dateRangeFilter.startName) ||
        searchParams.get(dateRangeFilter.endName)),
  );
  const hasExtraFilters = clearFilterKeys?.some(key => searchParams.has(key));
  function changeFilter(name: string, value: string) {
    pendingQueryRef.current = queryRef.current;
    navigate({ q: queryRef.current, [name]: value });
  }

  const advancedFilters = filters.filter(filter => filter.advanced);
  const inlineFilters = filters.filter(filter => !filter.advanced);
  const activeAdvanced = advancedFilters.filter(filter => searchParams.get(filter.name)).length;
  const filterPopover = advancedFilters.length > 0 && <ToolbarFilterPopover active={activeAdvanced}>
    {advancedFilters.map(filter => renderFilter(filter, "popover"))}
  </ToolbarFilterPopover>;

  function renderFilter(filter: DataTableFilter, placement: "inline" | "popover") {
    const selectedValue =
      searchParams.get(filter.name) ?? filter.value ?? "";

    return (
      <div
        key={filter.name}
        className={placement === "popover" ? "w-full" : `${compactFiltersOnMobile ? "max-sm:hidden " : ""}${filter.className ?? "w-full sm:w-[180px]"}`}
      >
        {filter.searchable ? <AppSearchSelect
          id={`toolbar-filter-${filter.name}${compactFiltersOnMobile && !filter.advanced && placement === "popover" ? "-mobile" : ""}`}
          label={filter.label}
          value={filter.options.find(option => option.value === selectedValue) ?? null}
          options={filter.options}
          placeholder={filter.placeholder ?? filter.label}
          clearable
          onChange={option => changeFilter(filter.name, option?.value ?? "")}
        /> : <AppSelect
          ariaLabel={filter.label}
          value={selectedValue || "ALL"}
          placeholder={filter.placeholder ?? filter.label}
          options={[
            {
              value: "ALL",
              label: filter.placeholder ?? filter.label,
            },
            ...filter.options,
          ]}
          onValueChange={(value) => changeFilter(filter.name, value === "ALL" ? "" : value)}
          className="h-9"
        />}
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-2 border-border/70 px-3 py-3 sm:px-4 lg:flex-row lg:items-center ${standalone ? "overflow-hidden rounded-xl border bg-card" : "border-b"}`}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {leading}
        {advancedFiltersPlacement === "leading" && filterPopover}
        {/* Live search input */}
        {searchable && <div className={`relative flex h-9 w-full min-w-0 flex-1 items-center rounded-lg border border-input bg-background ${searchLeading ? "sm:min-w-[320px]" : "sm:min-w-[200px]"} ${fullWidthMobileSearch ? "max-sm:min-w-full" : ""}`}>
          {searchLeading}
          <Search className={`pointer-events-none absolute top-1/2 size-4 -translate-y-1/2 text-muted-foreground ${searchLeading ? "left-[7.25rem]" : "left-3"}`} />

          <input
            type="text"
            value={draftQuery}
            onChange={(event) => {
              const value = event.target.value;

              queryRef.current = value;
              setDraftQuery(value);
            }}
            placeholder={searchPlaceholder}
            aria-label="Search records"
            className="h-full min-w-0 flex-1 rounded-lg bg-transparent pl-9 pr-9 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          />

          {hasSearch && (
            <button
              type="button"
              onClick={() => {
                setDraftQuery("");
                updateSearch("");
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 inline-flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          )}
        </div>}

        {compactFiltersOnMobile && inlineFilters.length > 0 && (
          <div className="shrink-0 sm:hidden">
            <ToolbarFilterPopover active={inlineFilters.filter(filter => searchParams.get(filter.name)).length}>
              {inlineFilters.map(filter => renderFilter(filter, "popover"))}
            </ToolbarFilterPopover>
          </div>
        )}

        {inlineFilters.map(filter => renderFilter(filter, "inline"))}

        {dateRangeFilter && (
          <DataTableDateRangeFilter
            label={dateRangeFilter.label}
            startValue={searchParams.get(dateRangeFilter.startName) ?? ""}
            endValue={searchParams.get(dateRangeFilter.endName) ?? ""}
            onApply={(startValue, endValue) => {
              pendingQueryRef.current = queryRef.current;
              navigate({
                q: queryRef.current,
                [dateRangeFilter.startName]: startValue,
                [dateRangeFilter.endName]: endValue,
              });
            }}
            onClear={() => {
              pendingQueryRef.current = queryRef.current;
              navigate({
                q: queryRef.current,
                [dateRangeFilter.startName]: "",
                [dateRangeFilter.endName]: "",
              });
            }}
          />
        )}

        {/* Reset search and filters */}
        {(hasFilters || hasDateFilter || hasExtraFilters || (!clearFilterKeys && hasSearch)) && (
          <button
            type="button"
            onClick={() => {
              if (!clearFilterKeys) {
                setDraftQuery("");
                queryRef.current = "";
              }
              pendingQueryRef.current = queryRef.current;
              const updates: Record<string, string> = {
                q: queryRef.current,
              };
              for (const key of clearFilterKeys ?? []) updates[key] = "";

              for (const filter of filters) {
                updates[filter.name] = "";
              }

              if (dateRangeFilter) {
                updates[dateRangeFilter.startName] = "";
                updates[dateRangeFilter.endName] = "";
              }

              navigate(updates);
            }}
            className="inline-flex h-9 cursor-pointer items-center justify-center rounded-lg border border-input bg-background px-3 text-xs font-medium transition-colors hover:bg-muted"
          >
            {clearFilterKeys ? "Clear All" : "Reset"}
          </button>
        )}
      </div>

      {(actions || normalActions || (advancedFilters.length > 0 && advancedFiltersPlacement !== "leading")) && (
        <div className="flex w-full shrink-0 flex-wrap items-center gap-2 lg:ml-auto lg:w-auto lg:justify-end">
          {advancedFiltersPlacement !== "leading" && filterPopover}
          {actions}
          {normalActions}
        </div>
      )}
    </div>
  );
}
