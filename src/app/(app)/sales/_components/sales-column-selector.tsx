"use client";

import { useState } from "react";
import { Check, Columns3, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuList,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  equalSalesColumnSelection,
  setSalesOptionalColumnVisibility,
  type SalesOptionalColumn,
} from "../_lib/sales-directory";
import { useSalesDirectoryPreferences } from "./sales-directory-preferences";

type ColumnOption = { key: SalesOptionalColumn; label: string };

export const SALES_COLUMN_GROUPS: Array<{
  label: string;
  options: ColumnOption[];
}> = [
  {
    label: "Customer Details",
    options: [
      { key: "additionalMobile", label: "Additional Mobile" },
      { key: "address", label: "Address" },
      { key: "area", label: "Collection Area" },
    ],
  },
  {
    label: "Sale & Product Details",
    options: [
      { key: "totalQuantity", label: "Total Quantity" },
      { key: "productNames", label: "Product Names" },
      { key: "brands", label: "Brands" },
    ],
  },
  {
    label: "Financial Details",
    options: [{ key: "totalReceived", label: "Total Received" }],
  },
  {
    label: "Installments",
    options: [
      { key: "installmentCount", label: "Installment Count" },
      { key: "firstDueDate", label: "First Due Date" },
      { key: "firstInstallmentAmount", label: "First Installment Amount" },
      { key: "nextUnpaidDueDate", label: "Next Unpaid Due Date" },
      { key: "finalDueDate", label: "Final Due Date" },
      { key: "finalInstallmentAmount", label: "Final Installment Amount" },
    ],
  },
  {
    label: "Collections & Payments",
    options: [
      { key: "paymentCount", label: "Payment Count" },
      { key: "latestPaymentDate", label: "Latest Payment Date" },
      { key: "latestPaymentAmount", label: "Latest Payment Amount" },
      { key: "lastCollectedBy", label: "Last Collected By" },
    ],
  },
  {
    label: "Status & Record Details",
    options: [
      { key: "registeredAt", label: "Registered At" },
      { key: "updatedAt", label: "Last Updated" },
    ],
  },
];

export const SALES_COLUMN_OPTIONS = SALES_COLUMN_GROUPS.flatMap(
  (group) => group.options,
);

export function SalesColumnSelector() {
  const { optionalColumns, applyColumns } = useSalesDirectoryPreferences();
  const [open, setOpen] = useState(false);
  const [draftColumns, setDraftColumns] =
    useState<SalesOptionalColumn[]>(optionalColumns);
  const hasChanges = !equalSalesColumnSelection(draftColumns, optionalColumns);

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    setDraftColumns(optionalColumns);
  }

  function applyDraft() {
    if (!hasChanges) return;
    applyColumns(draftColumns);
    setOpen(false);
  }

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon-lg"
                  aria-label="Columns"
                />
              }
            />
          }
        >
          <Columns3 className="size-4" />
        </TooltipTrigger>
        <TooltipContent>Columns</TooltipContent>
      </Tooltip>

      <DropdownMenuContent
        align="end"
        className="flex max-h-[min(32rem,var(--available-height))] w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border border-border/80 p-0 shadow-lg"
      >
        <div className="shrink-0 border-b border-border/70 px-3.5 py-3">
          <p className="text-sm font-semibold">Customize columns</p>
          {hasChanges && (
            <p className="mt-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
              Changes not applied
            </p>
          )}
        </div>

        <DropdownMenuList className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 py-1.5 [scrollbar-gutter:stable]">
            {SALES_COLUMN_GROUPS.map((group) => (
              <DropdownMenuGroup key={group.label} className="py-0.5">
                <DropdownMenuLabel className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide">
                  {group.label}
                </DropdownMenuLabel>
                {group.options.map((option) => (
                  <DropdownMenuCheckboxItem
                    key={option.key}
                    checked={draftColumns.includes(option.key)}
                    closeOnClick={false}
                    className="min-h-8 px-2 py-1.5 pr-8 text-xs"
                    onCheckedChange={(checked) =>
                      setDraftColumns((current) =>
                        setSalesOptionalColumnVisibility(
                          current,
                          option.key,
                          checked,
                        ),
                      )
                    }
                  >
                    {option.label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-popover px-3 py-2.5">
            <DropdownMenuItem
              closeOnClick={false}
              disabled={draftColumns.length === 0}
              onClick={() => setDraftColumns([])}
              className="h-7 cursor-pointer px-2 text-xs text-muted-foreground"
            >
              <RotateCcw className="size-3.5" />
              Reset
            </DropdownMenuItem>
            <DropdownMenuItem
              closeOnClick={false}
              disabled={!hasChanges}
              onClick={applyDraft}
              className="h-7 cursor-pointer justify-center bg-primary px-2.5 text-xs font-medium text-primary-foreground focus:bg-primary/90 focus:text-primary-foreground"
            >
              <Check className="size-3.5" />
              Apply Columns
            </DropdownMenuItem>
          </div>
        </DropdownMenuList>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
