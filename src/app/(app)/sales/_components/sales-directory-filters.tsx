"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { AppSelect } from "@/components/common/app-select";
import { Button } from "@/components/ui/button";
import { ToolbarFilterPopover } from "@/components/common/toolbar-filter-popover";

const statusOptions = [
  { value: "ALL", label: "All statuses" },
  { value: "ACTIVE", label: "Active" },
  { value: "COLLECTIONS_SUSPENDED", label: "Collections suspended" },
  { value: "PAID", label: "Paid" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "WRITTEN_OFF", label: "Written off" },
];

type Props = {
  values: {
    status: string;
    salesman: string;
    area: string;
    saleFrom: string;
    saleTo: string;
  };
  salespeople: { value: string; label: string }[];
  areas: string[];
};

export function SalesDirectoryFilters({ values, salespeople, areas }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [draft, setDraft] = React.useState(values);
  const activeCount = [
    values.status,
    values.salesman,
    values.area,
    values.saleFrom || values.saleTo,
  ].filter(Boolean).length;

  function navigate(clear: boolean) {
    const query = new URLSearchParams(searchParams.toString());
    for (const key of [
      "status",
      "salesman",
      "area",
      "saleFrom",
      "saleTo",
      "page",
    ])
      query.delete(key);
    if (!clear) {
      for (const key of [
        "status",
        "salesman",
        "area",
        "saleFrom",
        "saleTo",
      ] as const) {
        const value = draft[key].trim();
        if (value && value !== "ALL") query.set(key, value);
      }
    }
    const suffix = query.toString();
    router.push(suffix ? `/sales?${suffix}` : "/sales", { scroll: false });
  }

  return (
    <ToolbarFilterPopover active={activeCount}>
      <form
        id="sales-directory-filters"
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          navigate(false);
        }}
      >
        <FilterField label="Sale status">
          <AppSelect
            ariaLabel="Sale status"
            value={draft.status || "ALL"}
            onValueChange={(status) =>
              setDraft((current) => ({ ...current, status }))
            }
            options={statusOptions}
          />
        </FilterField>
        <FilterField label="Salesman">
          <AppSelect
            ariaLabel="Salesman"
            value={draft.salesman || "ALL"}
            onValueChange={(salesman) =>
              setDraft((current) => ({ ...current, salesman }))
            }
            options={[{ value: "ALL", label: "All salesmen" }, ...salespeople]}
          />
        </FilterField>
        <FilterField label="Collection area">
          <AppSelect
            ariaLabel="Collection area"
            value={draft.area || "ALL"}
            onValueChange={(area) =>
              setDraft((current) => ({ ...current, area }))
            }
            options={[
              { value: "ALL", label: "All areas" },
              ...areas.map((area) => ({ value: area, label: area })),
            ]}
          />
        </FilterField>
        <div className="grid grid-cols-2 gap-2">
          <FilterField label="Sale date from">
            <DateFilter
              value={draft.saleFrom}
              onChange={(saleFrom) =>
                setDraft((current) => ({
                  ...current,
                  saleFrom,
                    saleTo:
                      current.saleTo &&
                      (!saleFrom || current.saleTo < saleFrom)
                        ? ""
                        : current.saleTo,
                }))
              }
            />
          </FilterField>
          <FilterField label="Sale date to">
            <DateFilter
              value={draft.saleTo}
              disabled={!draft.saleFrom}
              min={draft.saleFrom}
              onChange={(saleTo) =>
                setDraft((current) => ({ ...current, saleTo }))
              }
            />
          </FilterField>
        </div>
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => navigate(true)}
          >
            Clear Filters
          </Button>
          <Button type="submit" size="sm">
            Apply filters
          </Button>
        </div>
      </form>
    </ToolbarFilterPopover>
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

function DateFilter({
  value,
  onChange,
  disabled,
  min,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  min?: string;
}) {
  return <AppDatePicker value={value} onChange={onChange} allowTyping disabled={disabled} min={min} />;
}
