"use client";

import { useState } from "react";
import { format } from "date-fns";
import { CalendarIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { initialCalendarMonth } from "./date-picker-month";
import { AppInput } from "@/components/common/app-input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

type AppDatePickerProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  name?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  max?: string;
  min?: string;
  allowTyping?: boolean;
  displayMonth?: string;
};

function parseDate(value: string): Date | undefined {
  if (!value) return undefined;

  const [year, month, day] = value.split("-").map(Number);

  if (!year || !month || !day) return undefined;

  const date = new Date(year, month - 1, day);

  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
    ? date
    : undefined;
}

export function AppDatePicker({
  value,
  onChange,
  placeholder = "Select date",
  name,
  disabled = false,
  className,
  id,
  max,
  min,
  allowTyping = false,
  displayMonth,
}: AppDatePickerProps) {
  const selectedDate = parseDate(value);
  const requestedMonth = parseDate(displayMonth ?? "");
  const maxDate = max ? parseDate(max) : undefined;
  const minDate = min ? parseDate(min) : undefined;
  const [open, setOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState<Date | undefined>();
  const [typed, setTyped] = useState("");
  const typedDate = parseDate(typed);
  const validTyped = /^\d{4}-\d{2}-\d{2}$/.test(typed) && Boolean(typedDate) && (!max || typed <= max) && (!min || typed >= min);

  return (
    <>
      {name && <input type="hidden" name={name} value={value} />}

      <Popover open={open} onOpenChange={next => { setOpen(next); if (next) { setTyped(value); setCalendarMonth(initialCalendarMonth(requestedMonth, selectedDate, allowTyping)); } }}>
        <PopoverTrigger
          render={
            <Button
              id={id}
              type="button"
              variant="outline"
              disabled={disabled}
              className={cn(
                "h-9 w-full justify-between rounded-lg border-border/80 bg-background px-3 text-left text-sm font-normal shadow-none transition-all hover:bg-muted/30",
                !selectedDate && "text-muted-foreground",
                className,
              )}
            >
              <span className="min-w-0 truncate">
                {selectedDate
                  ? format(selectedDate, "dd MMM yyyy")
                  : placeholder}
              </span>

              <CalendarIcon className="size-4 shrink-0 text-muted-foreground" />
            </Button>
          }
        />

        <PopoverContent
          align="start"
          className="max-h-[min(var(--available-height,100dvh),calc(100dvh-1rem))] w-auto max-w-[calc(100vw-1rem)] overflow-auto overscroll-contain rounded-xl border-border/80 p-2 shadow-xl"
        >
          {allowTyping && <div className="flex shrink-0 items-end gap-2 px-2 pt-1">
            <label className="min-w-0 space-y-1 text-xs">Date (YYYY-MM-DD)
              <AppInput value={typed} placeholder="YYYY-MM-DD" onChange={event => setTyped(event.target.value)}
                onKeyDown={event => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  if (validTyped) { onChange(typed); setOpen(false); }
                }} />
            </label>
            <Button type="button" disabled={!validTyped} onClick={() => { onChange(typed); setOpen(false); }}>Set date</Button>
          </div>}
          <Calendar
            mode="single"
            month={calendarMonth}
            onMonthChange={setCalendarMonth}
            startMonth={minDate ? new Date(minDate.getFullYear(), minDate.getMonth(), 1) : undefined}
            endMonth={maxDate ? new Date(maxDate.getFullYear(), maxDate.getMonth(), 1) : undefined}
            selected={selectedDate}
            disabled={[
              ...(minDate ? [{ before: minDate }] : []),
              ...(maxDate ? [{ after: maxDate }] : []),
            ]}
            onSelect={(date) => {
              if (!date) return;

              const year = date.getFullYear();
              const month = String(date.getMonth() + 1).padStart(2, "0");
              const day = String(date.getDate()).padStart(2, "0");

              onChange(`${year}-${month}-${day}`);
              if (allowTyping) setOpen(false);
            }}
            className="p-2"
          />
        </PopoverContent>
      </Popover>
    </>
  );
}
