"use client";

import { useEffect, useRef, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown } from "lucide-react";
import { AppInput } from "./app-input";

export type AppSearchOption = {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
  createOption?: boolean;
};

export type AppSearchPage = {
  options: AppSearchOption[];
  nextCursor: string | null;
};

export function AppSearchSelect({
  id,
  label,
  value,
  options = [],
  onChange,
  search,
  searchPage,
  placeholder = "Select an option",
  searchPlaceholder = "Search options",
  emptyMessage = "No matching options",
  disabled,
  required,
  clearable,
  invalid,
  createOptionLabel,
  onCreateOption,
}: {
  id: string;
  label: string;
  value: AppSearchOption | null;
  options?: AppSearchOption[];
  onChange: (value: AppSearchOption | null) => void;
  search?: (query: string) => Promise<AppSearchOption[]>;
  searchPage?: (query: string, cursor?: string) => Promise<AppSearchPage>;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  invalid?: boolean;
  createOptionLabel?: (value: string) => string;
  onCreateOption?: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{
    query: string;
    search?: NonNullable<typeof search>;
    searchPage?: NonNullable<typeof searchPage>;
    options: AppSearchOption[];
    nextCursor: string | null;
    loadingMore?: boolean;
    moreFailed?: boolean;
    failed?: boolean;
  }>();
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchGeneration = useRef(0);
  const loadingMore = useRef(false);
  if (disabled && open) {
    setOpen(false);
    setQuery("");
    setResult(undefined);
  }
  useEffect(() => {
    if (disabled || !open || (!search && !searchPage)) return;
    const generation = ++searchGeneration.current;
    loadingMore.current = false;
    let current = true;
    const timer = setTimeout(
      () => {
        const pending = searchPage
          ? searchPage(query)
          : search!(query).then((options) => ({ options, nextCursor: null }));
        void pending.then(
          (page) => {
            if (current && generation === searchGeneration.current) {
              setResult({ query, search, searchPage, ...page });
            }
          },
          () => {
            if (current && generation === searchGeneration.current) {
              setResult({ query, search, searchPage, options: [], nextCursor: null, failed: true });
            }
          },
        );
      },
      query ? 180 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [disabled, open, query, search, searchPage]);
  const currentResult = result?.search === search && result?.searchPage === searchPage && result?.query === query ? result : undefined;
  const isSearchable = Boolean(search || searchPage);
  const loading = Boolean(isSearchable && !currentResult);
  const availableItems = isSearchable
    ? currentResult?.options ?? []
    : options;
  const normalizedQuery = query.trim().replace(/\s+/g, " ");
  const normalizedIdentity = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const canCreate = Boolean(onCreateOption && createOptionLabel && normalizedQuery && !loading &&
    !availableItems.some((option) => normalizedIdentity(option.label) === normalizedIdentity(normalizedQuery)));
  const items = canCreate
    ? [...availableItems, { value: `__create__${normalizedQuery}`, label: createOptionLabel?.(normalizedQuery) ?? `Create “${normalizedQuery}”`, createOption: true }]
    : availableItems;

  function loadMore() {
    const page = currentResult;
    if (!searchPage || !page?.nextCursor || page.loadingMore || loadingMore.current) return;
    const generation = searchGeneration.current;
    const cursor = page.nextCursor;
    loadingMore.current = true;
    setResult((current) => current === page ? { ...page, loadingMore: true, moreFailed: false } : current);
    void searchPage(query, cursor).then(
      (nextPage) => {
        if (generation !== searchGeneration.current) return;
        setResult((current) => {
          if (current?.searchPage !== searchPage || current.search !== search || current.query !== query) return current;
          const seen = new Set(current.options.map((option) => option.value));
          return {
            ...current,
            options: [...current.options, ...nextPage.options.filter((option) => !seen.has(option.value))],
            nextCursor: nextPage.nextCursor,
            loadingMore: false,
            moreFailed: false,
          };
        });
      },
      () => {
        if (generation !== searchGeneration.current) return;
        setResult((current) => current?.searchPage === searchPage && current.search === search && current.query === query
          ? { ...current, loadingMore: false, moreFailed: true }
          : current);
      },
    ).finally(() => {
      if (generation === searchGeneration.current) loadingMore.current = false;
    });
  }

  return (
    <Combobox.Root
      items={items}
      filter={isSearchable ? null : undefined}
      value={value}
      isItemEqualToValue={(item, selected) => item.value === selected.value}
      onValueChange={(option) => {
        if (option?.createOption) {
          onCreateOption?.(normalizedQuery);
          setOpen(false);
          setQuery("");
          setResult(undefined);
          return;
        }
        onChange(option);
      }}
      inputValue={query}
      onInputValueChange={setQuery}
      open={open && !disabled}
      onOpenChange={(next) => {
        if (next && disabled) return;
        setOpen(next);
        if (!next) {
          setQuery("");
          setResult(undefined);
        }
      }}
      disabled={disabled}
      required={required}
      autoHighlight
    >
      <Combobox.Trigger
        id={id}
        ref={trigger}
        type="button"
        aria-label={`${label}: ${value?.label ?? placeholder}`}
        aria-invalid={invalid || undefined}
        className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-border/80 bg-background px-3 text-sm outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/20 disabled:opacity-50 cursor-pointer data-[invalid=true]:border-destructive data-[invalid=true]:ring-1 data-[invalid=true]:ring-destructive/50"
      >
        <span className={`truncate ${value ? "" : "text-muted-foreground"}`}>
          {value?.label ?? placeholder}
        </span>
        <ChevronDown
          className="size-4 shrink-0 text-muted-foreground cursor-pointer"
          aria-hidden="true"
        />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} align="start" className="z-[60]">
          <Combobox.Popup
            initialFocus={input}
            finalFocus={trigger}
            className="flex max-h-[min(18rem,var(--available-height))] w-[min(max(14rem,var(--anchor-width)),var(--available-width))] flex-col rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg"
          >
            <div className="flex shrink-0 gap-1">
              <Combobox.Input
                render={<AppInput ref={input} />}
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
              />
              {clearable && !required && value && (
                <button
                  type="button"
                  className="rounded-md px-2 text-xs text-primary hover:bg-muted"
                  onClick={() => {
                    onChange(null);
                    setOpen(false);
                    setQuery("");
                    setResult(undefined);
                  }}
                >
                  Clear
                </button>
              )}
            </div>
            <Combobox.Empty
              className="p-2 text-xs text-muted-foreground"
              role="status"
            >
              {loading
                ? "Searching…"
                : currentResult?.failed && search
                  ? "Search unavailable. Try again."
                  : emptyMessage}
            </Combobox.Empty>
            <Combobox.List
              className="min-h-0 overflow-y-auto overscroll-contain"
              onScroll={(event) => {
                const list = event.currentTarget;
                if (list.scrollHeight - list.scrollTop - list.clientHeight < 72) loadMore();
              }}
            >
              {(option: AppSearchOption) => (
                <Combobox.Item
                  key={option.value}
                  value={option}
                  disabled={option.disabled}
                  className="flex cursor-default items-center justify-between gap-2 rounded-md px-2 py-2 text-sm data-highlighted:bg-accent data-disabled:opacity-45"
                >
                  <span className="min-w-0 wrap-anywhere">
                    <span className="block">{option.label}</span>
                    {option.description && <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">{option.description}</span>}
                  </span>
                  <Combobox.ItemIndicator>
                    <Check className="size-4" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
            {currentResult?.loadingMore && (
              <p role="status" className="px-2 py-1 text-[11px] text-muted-foreground">Loading more results…</p>
            )}
            {currentResult?.moreFailed && (
              <p role="status" className="px-2 py-1 text-[11px] text-destructive">Could not load more results. Scroll to retry.</p>
            )}
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
