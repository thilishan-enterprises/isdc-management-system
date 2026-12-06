"use client";

import { useState } from "react";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { FormField } from "@/components/common/form-field";
import { Button } from "@/components/ui/button";

export function CommissionFilters({ employees, employeeId, day, today, status, query }: {
  employees: AppSearchOption[]; employeeId: string; day: string; today: string; status: string; query: string;
}) {
  const [employee, setEmployee] = useState(employees.find(item => item.value === employeeId) ?? null);
  const [date, setDate] = useState(day);
  return <form action="/sales/employee-commissions" className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3">
    <input type="hidden" name="employee" value={employee?.value ?? ""} />
    <input type="hidden" name="status" value={status} />
    <input type="hidden" name="q" value={query} />
    <FormField htmlFor="commission-employee" label="Employee">
      <AppSearchSelect id="commission-employee" label="Employee" value={employee} options={employees} onChange={setEmployee}
        placeholder="Select an employee" searchPlaceholder="Find an employee" />
    </FormField>
    <FormField htmlFor="commission-day" label="Business date" required>
      <AppDatePicker id="commission-day" name="day" value={date} onChange={setDate} max={today} allowTyping />
    </FormField>
    <Button type="submit" variant="outline" size="sm">Show commission</Button>
  </form>;
}
