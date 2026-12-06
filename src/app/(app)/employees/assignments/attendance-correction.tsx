"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { AppSelect } from "@/components/common/app-select";
import { TextField, EmployeeForm } from "../forms";
import { attendanceLabels } from "@/lib/employee-dates";
import { saveEmployeeAttendance } from "../actions";

export function AttendanceCorrection({ employeeId, employeeName, day, version, status, notes, canReset }: {
  employeeId: string; employeeName: string; day: string; version: string; status: string; notes: string; canReset: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={`Correct attendance for ${employeeName}`}>Correct</Button>
    {open && <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-3" onMouseDown={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section role="dialog" aria-modal="true" aria-labelledby={`attendance-title-${employeeId}`} className="max-h-[min(90vh,44rem)] w-full max-w-lg overflow-y-auto rounded-xl border bg-background p-5 shadow-xl">
        <header className="mb-4 flex items-start justify-between gap-3">
          <div><h2 id={`attendance-title-${employeeId}`} className="text-base font-semibold">Correct attendance</h2><p className="text-sm text-muted-foreground">{employeeName} · {day}. Changes require a reason and are recorded in the audit history.</p></div>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>Close</Button>
        </header>
        <EmployeeForm key={employeeId + day + version} save={saveEmployeeAttendance} label="Save attendance" onSaved={() => setOpen(false)}>
          <input type="hidden" name="employeeId" value={employeeId} /><input type="hidden" name="day" value={day} />
          <input type="hidden" name="version" value={version} />
          <AppSelect name="status" ariaLabel="Attendance status" defaultValue={status} required className="my-2"
            placeholder="Select attendance" options={Object.entries(attendanceLabels).map(([value, label]) => ({ value, label }))} />
          <TextField name="notes" label="Attendance reason" initial={notes} maxLength={1000} required />
        </EmployeeForm>
        {canReset && <div className="mt-3 border-t pt-3"><EmployeeForm save={saveEmployeeAttendance} label="Reset to Automatic" confirm="Clear this manual attendance override? The automatic attendance result will be restored." onSaved={() => setOpen(false)}>
          <input type="hidden" name="employeeId" value={employeeId} /><input type="hidden" name="day" value={day} />
          <input type="hidden" name="version" value={version} /><input type="hidden" name="reset" value="1" />
        </EmployeeForm></div>}
      </section>
    </div>}
  </>;
}
