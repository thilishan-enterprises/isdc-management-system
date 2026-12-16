"use client";

import { useEffect, useState } from "react";
import { getDriverSuggestion } from "./driver-actions";
import type { DriverDecision } from "@/lib/employee-driver";

type Props = {
  employeeId: string; day: string; activity: "SALES" | "COLLECTIONS"; locked?: boolean;
  restoredDecision?: DriverDecision; preserveRestoredDecision?: boolean;
  onDecision: (value: DriverDecision | undefined) => void;
};

export function DriverOption(props: Props) {
  if (!props.employeeId || !props.day) return null;
  return <DriverChoice key={props.employeeId + ":" + props.day} {...props} />;
}

function DriverChoice({ employeeId, day, activity, locked, restoredDecision, preserveRestoredDecision, onDecision }: Props) {
  const [hint, setHint] = useState<Awaited<ReturnType<typeof getDriverSuggestion>>>();
  const [choice, setChoice] = useState<boolean | undefined>(restoredDecision === "assign" ? true
    : restoredDecision === "decline" ? false : undefined);
  useEffect(() => {
    let current = true;
    void getDriverSuggestion(employeeId, day, activity).then(value => { if (current) setHint(value); })
      .catch(() => { if (current) setHint(null); });
    return () => { current = false; };
  }, [employeeId, day, activity]);
  const selected = choice ?? (preserveRestoredDecision ? restoredDecision === "suggested" : hint?.suggested);
  const decision = !hint || hint.assigned ? undefined
    : choice !== undefined ? choice ? "assign" : "decline" : hint.suggested ? "suggested" : undefined;
  useEffect(() => {
    if (preserveRestoredDecision && (choice === undefined || !hint || hint.assigned)) return;
    onDecision(decision);
    if (!preserveRestoredDecision) return () => onDecision(undefined);
  }, [choice, decision, hint, onDecision, preserveRestoredDecision]);
  if (!hint) return null;
  if (hint.assigned) return <p className="text-xs text-muted-foreground">Driver is already assigned for this date.</p>;
  return <label className="flex items-center gap-2 text-sm">
    <input type="checkbox" checked={Boolean(selected)} disabled={locked} onChange={event => setChoice(event.target.checked)} />
    Also assign Driver duty for this date
    {preserveRestoredDecision && choice === undefined && restoredDecision === "suggested" && !hint.suggested &&
      <span className="text-xs text-muted-foreground">The automatic suggestion changed. Review Driver duty.</span>}
  </label>;
}
