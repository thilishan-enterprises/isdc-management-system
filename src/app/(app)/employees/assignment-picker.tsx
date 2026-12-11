"use client";
import { useCallback, useState } from "react";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { FormField } from "@/components/common/form-field";
import { searchEmployeeOptions } from "./actions";

export function AssignmentPicker({ scope, id, day, initial, onSelection }: {
  scope: "employee" | "task"; id: string; day?: string; initial?: AppSearchOption; onSelection?: (option: AppSearchOption | null) => void;
}) {
  const [selected, setSelected] = useState<AppSearchOption | null>(initial ?? null);
  const search = useCallback((query: string) => searchEmployeeOptions(query, scope, day), [scope, day]);
  const label = scope === "employee" ? "Employee" : "Task type";
  return <FormField htmlFor={id} label={label} required>
    <input type="hidden" name={scope === "employee" ? "employeeId" : "taskTypeId"} value={selected?.value ?? ""} />
    <AppSearchSelect id={id} label={label} clearable search={search} onChange={option => { setSelected(option); onSelection?.(option); }}
      value={selected} placeholder={"Select " + label.toLowerCase()} searchPlaceholder={"Search " + label.toLowerCase()} />
  </FormField>;
}
