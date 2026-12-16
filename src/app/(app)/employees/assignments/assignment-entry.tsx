"use client";

import { useState } from "react";
import type { AppSearchOption } from "@/components/common/app-search-select";
import { AssignmentPicker } from "../assignment-picker";
import { AssignmentTaskPicker } from "./assignment-task-picker";
import { useMarkEmployeeDraft } from "../forms";

export function AssignmentEntry({ tasks, driverTaskId, driverAmount, day, initial }: {
  tasks: { id: string; name: string; kind: string }[]; driverTaskId: string; driverAmount?: string; day: string; initial?: AppSearchOption;
}) {
  const [employee, setEmployee] = useState<AppSearchOption | null>(initial ?? null);
  const markDirty = useMarkEmployeeDraft();
  return <div className="grid items-start gap-4 xl:grid-cols-[minmax(16rem,1fr)_minmax(28rem,2fr)]">
    <AssignmentPicker id="assignment-employee" scope="employee" day={day} initial={initial} onSelection={selection => {
      if (selection?.value !== employee?.value) markDirty();
      setEmployee(selection);
    }} />
    <AssignmentTaskPicker key={employee?.value ?? "none"} tasks={tasks} driverTaskId={driverTaskId} driverAmount={driverAmount} employeeId={employee?.value ?? ""} day={day} />
  </div>;
}
