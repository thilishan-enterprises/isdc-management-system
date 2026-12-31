"use client";

import { useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { AppSearchSelect } from "@/components/common/app-search-select";
import { AppSelect } from "@/components/common/app-select";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { ToolbarFilterPopover } from "@/components/common/toolbar-filter-popover";
import { Button } from "@/components/ui/button";

type Collector = { id: string; fullName: string };
type Props = {
  view: string;
  collectors: Collector[];
  actions: React.ReactNode;
};

export function CollectionsToolbar({ view, collectors, actions }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const hasPayments = view === "payments" || view === "overview";
  const keys = useMemo(
    () => ["employee", "period", "method", "kind", "status", "from", "to"],
    [],
  );
  const active = keys.filter((key) => Boolean(params.get(key))).length;
  const [draft, setDraft] = useState(() =>
    Object.fromEntries(keys.map((key) => [key, params.get(key) ?? ""])),
  );

  function update(name: string, value: string) {
    setDraft((current) => ({ ...current, [name]: value }));
  }
  function apply(clear = false) {
    const next = new URLSearchParams(params.toString());
    for (const key of [...keys, "sort", "direction", "page"]) next.delete(key);
    if (!clear)
      for (const key of keys) if (draft[key]) next.set(key, draft[key]);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  }
  const collectorOptions = collectors.map((row) => ({
    value: row.id,
    label: row.fullName,
  }));
  const dueOptions = [
    { value: "today", label: "Due today" },
    { value: "overdue", label: "Overdue" },
    { value: "upcoming", label: "Upcoming" },
    { value: "suspended", label: "Collections suspended" },
  ];
  const typeOptions = [
    { value: "INDIVIDUAL", label: "Individual" },
    { value: "BATCH", label: "Batch" },
  ];

  return (
    <DataTableToolbar
      standalone
      fullWidthMobileSearch
      searchPlaceholder="Bill, customer or reference"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ToolbarFilterPopover active={active} buttonClassName="h-9">
            <form
              className="mt-3 space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                apply();
              }}
            >
              <FilterField
                label={view === "due" ? "Original salesperson" : "Collector"}
              >
                <AppSearchSelect
                  id="collections-filter-employee"
                  label={view === "due" ? "Original salesperson" : "Collector"}
                  value={
                    collectorOptions.find(
                      (item) => item.value === draft.employee,
                    ) ?? null
                  }
                  options={collectorOptions}
                  placeholder="All collectors"
                  clearable
                  onChange={(item) => update("employee", item?.value ?? "")}
                />
              </FilterField>
              {view === "due" && (
                <FilterField label="Due status">
                  <AppSelect
                    ariaLabel="Due status"
                    value={draft.period || "ALL"}
                    options={[
                      { value: "ALL", label: "All collectible" },
                      ...dueOptions,
                    ]}
                    onValueChange={(value) =>
                      update("period", value === "ALL" ? "" : value)
                    }
                  />
                </FilterField>
              )}
              {hasPayments && (
                <>
                  <FilterField label="Date">
                    <AppSelect
                      ariaLabel="Date"
                      value={draft.period || "ALL"}
                      options={[
                        { value: "ALL", label: "Any date" },
                        { value: "today", label: "Today" },
                      ]}
                      onValueChange={(value) =>
                        update("period", value === "ALL" ? "" : value)
                      }
                    />
                  </FilterField>

                  <div className="grid grid-cols-2 gap-2">
                    <FilterField label="Collection date from">
                      <AppDatePicker
                        value={draft.from}
                        allowTyping
                        onChange={(value) => setDraft((current) => ({
                          ...current,
                          from: value,
                          to: current.to && value && current.to < value ? "" : current.to,
                          ...(value ? {} : { to: "" }),
                        }))}
                      />
                    </FilterField>
                    <FilterField label="Collection date to">
                      <AppDatePicker
                        value={draft.to}
                        allowTyping
                        disabled={!draft.from}
                        min={draft.from || undefined}
                        onChange={(value) => update("to", value)}
                      />
                    </FilterField>
                  </div>

                  <FilterField label="Method">
                    <AppSelect
                      ariaLabel="Method"
                      value={draft.method || "ALL"}
                      options={[
                        { value: "ALL", label: "All methods" },
                        { value: "CASH", label: "Cash" },
                        { value: "BANK_TRANSFER", label: "Bank transfer" },
                      ]}
                      onValueChange={(value) =>
                        update("method", value === "ALL" ? "" : value)
                      }
                    />
                  </FilterField>
                  <FilterField label="Type">
                    <AppSelect
                      ariaLabel="Type"
                      value={draft.kind || "ALL"}
                      options={[
                        { value: "ALL", label: "All entries" },
                        ...typeOptions,
                      ]}
                      onValueChange={(value) =>
                        update("kind", value === "ALL" ? "" : value)
                      }
                    />
                  </FilterField>
                  {view === "payments" && (
                    <FilterField label="Status">
                      <AppSelect
                        ariaLabel="Status"
                        value={draft.status || "ALL"}
                        options={[
                          { value: "ALL", label: "All statuses" },
                          { value: "POSTED", label: "Posted" },
                          { value: "VOIDED", label: "Voided" },
                        ]}
                        onValueChange={(value) =>
                          update("status", value === "ALL" ? "" : value)
                        }
                      />
                    </FilterField>
                  )}
                </>
              )}
              <div className="flex items-center justify-between gap-2 border-t pt-3">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => apply(true)}
                >
                  Clear Filters
                </Button>
                <Button type="submit" size="sm">
                  Apply filters
                </Button>
              </div>
            </form>
          </ToolbarFilterPopover>
          {actions}
        </div>
      }
    />
  );
}

function FilterField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block min-w-0 space-y-1.5 text-xs font-medium">
      <span className="block">{label}</span>
      {children}
    </label>
  );
}
