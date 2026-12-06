"use client";

import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";

type Task = { id: string; name: string; kind: string };

export function AssignmentTaskPicker({ tasks, driverTaskId, driverAmount }: {
  tasks: Task[]; driverTaskId: string; driverAmount?: string;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const driverSelected = selected.includes(driverTaskId);
  return <fieldset className="space-y-2 rounded-xl border bg-muted/10 p-3">
    <legend className="px-1 text-xs font-medium">Assigned duties</legend>
    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>Select one or more tasks</span><span aria-live="polite" className="tabular-nums">{selected.length} selected</span>
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      {tasks.map(task => <label key={task.id} className={`flex min-h-11 items-start gap-3 rounded-lg border p-2.5 text-sm transition-colors ${selected.includes(task.id) ? "border-primary/40 bg-primary/5" : "bg-card hover:bg-muted/40"}`}>
        <Checkbox name="taskTypeIds" value={task.id} checked={selected.includes(task.id)} onCheckedChange={checked =>
          setSelected(current => checked === true ? [...current, task.id] : current.filter(id => id !== task.id))} />
        <span className="min-w-0"><span className="font-medium">{task.name}</span>
          {task.id === driverTaskId && <span className="mt-0.5 block text-xs text-muted-foreground">Daily commission applies</span>}
        </span>
      </label>)}
    </div>
    {driverSelected && <p className="rounded-md bg-primary/5 p-2 text-xs text-primary">Driver duty selected{driverAmount ? ` · current daily commission ${formatSettlementMoney(driverAmount)}` : ""}. The saved assignment uses the current setting.</p>}
  </fieldset>;
}
