import { directoryLinks, directoryWindow } from "@/lib/directory-pagination";
import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { collectionDate, collectionDay, collectionDayMs } from "@/lib/collection-money";
import { dateText, describeEmployeeAttendance, employeeDay, withinEmployment } from "@/lib/employee-dates";
import { DataTable } from "@/components/common/data-table";
import { Button } from "@/components/ui/button";
import { DateField, EmployeeForm, TextField } from "../forms";
import { addEmployeeAssignments, copyEmployeeAssignments, saveEmployeeAssignment } from "../actions";
import { AssignmentPicker } from "../assignment-picker";
import { ExportLinks } from "../selection";
import { EmployeeLoading } from "../loading-state";
import { driverTaskId } from "@/lib/employee-driver";
import { AssignmentTaskPicker } from "./assignment-task-picker";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";
import { AttendanceCorrection } from "./attendance-correction";
import { EmployeeActionDialog } from "../action-dialog";
import { CopyAssignmentsDialog } from "./copy-assignments-dialog";

type DailyAssignmentsProps = { searchParams: Promise<{ day?: string; source?: string; employee?: string; assignmentsPage?: string; attendancePage?: string; size?: string }> };

export default function DailyAssignments(props: DailyAssignmentsProps) {
  return (
    <Suspense fallback={<EmployeeLoading label="Loading daily assignments" />}>
      <DailyAssignmentsContent {...props} />
    </Suspense>
  );
}

async function DailyAssignmentsContent({ searchParams }: DailyAssignmentsProps) {
  await connection();
  await requireAdmin();
  const query = await searchParams;
  const day = employeeDay(query.day ?? "") ?? employeeDay(collectionDay())!;
  const selectedDay = dateText(day);
  const source = employeeDay(query.source ?? "");
  const previous = dateText(new Date(+day - collectionDayMs));
  const begin = collectionDate(selectedDay)!;
  const end = new Date(+begin + collectionDayMs);
  const [assignmentCount, employeeCount] = await Promise.all([prisma.employeeAssignment.count({ where: { day } }), prisma.employee.count()]);
  const assignmentPage = directoryWindow({ page: query.assignmentsPage, size: query.size }, assignmentCount);
  const attendancePage = directoryWindow({ page: query.attendancePage, size: query.size }, employeeCount);
  const context = { ...query, day: selectedDay };
  const assignmentLinks = directoryLinks('/employees/assignments', context, 'assignmentsPage');
  const attendanceLinks = directoryLinks('/employees/assignments', context, 'attendancePage');
  const [assignments, employees, evidence, sales, payments, copyRows, taskOptions] = await Promise.all([
    prisma.employeeAssignment.findMany({ where: { day }, include: { employee: { select: { fullName: true } }, taskType: true }, orderBy: { id: "asc" }, skip: assignmentPage.skip, take: assignmentPage.take }),
    prisma.employee.findMany({ orderBy: [{ fullName: "asc" }, { id: "asc" }], select: { id: true, fullName: true, joiningDate: true, resignationDate: true, employmentPeriods: true }, skip: attendancePage.skip, take: attendancePage.take }),
    prisma.employeeAssignment.findMany({ where: { day }, select: { employeeId: true, taskTypeId: true, cancelledAt: true, taskType: { select: { kind: true } } } }),
    prisma.sale.groupBy({ by: ["salesEmployeeId"], where: { saleDate: { gte: day, lt: new Date(+day + collectionDayMs) }, salesEmployeeId: { not: null } } }),
    prisma.payment.groupBy({ by: ["collectedById"], where: { paymentDate: { gte: begin, lt: end }, status: "POSTED" } }),
    source ? prisma.employeeAssignment.findMany({ where: { day: source, cancelledAt: null },
      include: { employee: { select: { fullName: true } }, taskType: { select: { name: true } } },
      orderBy: [{ employeeId: "asc" }, { taskTypeId: "asc" }], take: 501 }) : [],
    prisma.employeeTaskType.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, kind: true } }),
  ]);
  const employeeIds = [...new Set([...sales.flatMap(row => row.salesEmployeeId ? [row.salesEmployeeId] : []), ...payments.map(row => row.collectedById)])];
  const [activityEmployees, attendance, selected] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, fullName: true }, orderBy: [{ fullName: "asc" }, { id: "asc" }] }),
    prisma.employeeAttendance.findMany({ where: { day, employeeId: { in: employees.map(row => row.id) } } }),
    query.employee ? prisma.employee.findUnique({ where: { id: query.employee }, select: { id: true, fullName: true, joiningDate: true, resignationDate: true, employmentPeriods: true } }) : null,
  ]);
  const active = evidence.filter(row => !row.cancelledAt);
  const driverRate = (copyRows.some(row => row.taskTypeId === driverTaskId) || taskOptions.some(row => row.id === driverTaskId))
    ? (await prisma.employeeCommissionSettings.findUnique({ where: { id: 1 }, select: { driverDailyAmount: true } }))?.driverDailyAmount.toFixed(2) : null;
  const review = activityEmployees.flatMap(employee => [
    ...(sales.some(row => row.salesEmployeeId === employee.id) && !active.some(row => row.employeeId === employee.id && row.taskType.kind === "SALES") ? ["Sales"] : []),
    ...(payments.some(row => row.collectedById === employee.id) && !active.some(row => row.employeeId === employee.id && row.taskType.kind === "COLLECTIONS") ? ["Collections"] : []),
  ].map(task => ({ employee, task })));
  const preselected = selected && withinEmployment(selectedDay, selected) ? selected : null;
  return <>
    <header className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-3">
      <form action="/employees/assignments" className="flex flex-wrap items-end gap-2">
        <DateField name="day" label="Business date" initial={selectedDay} />
        <Button type="submit" size="sm" variant="outline">Show date</Button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <ExportLinks scope="assignments" filters={{ day: selectedDay }} />
      </div>
    </header>
    <section className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
      <div><h2 className="text-sm font-semibold">Add assignment</h2><p className="text-xs text-muted-foreground">Choose an employee and one or more duties for {selectedDay}.</p></div>
        <EmployeeForm key={selectedDay + (preselected?.id ?? "")} save={addEmployeeAssignments} label="Add Assignments">
          <input type="hidden" name="day" value={selectedDay} />
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(16rem,1fr)_minmax(28rem,2fr)]">
            <AssignmentPicker id="assignment-employee" scope="employee" day={selectedDay}
              initial={preselected ? { value: preselected.id, label: preselected.fullName } : undefined} />
            <AssignmentTaskPicker tasks={taskOptions} driverTaskId={driverTaskId} driverAmount={driverRate ?? undefined} />
          </div>
        </EmployeeForm>
    </section>
    <div className="min-w-0 space-y-3">
        {review.length > 0 && <section className="space-y-1 rounded-xl border bg-card p-3 text-xs">
          <h2 className="font-semibold">Activity from recorded transactions</h2>
          {review.map(({employee, task}) => <p key={employee.id + task}>
            <Link className="text-primary hover:underline" href={"/employees/assignments?" + new URLSearchParams({ day: selectedDay, employee: employee.id })}>
              {employee.fullName} · {task}
            </Link>
          </p>)}
        </section>}
        <DataTable {...assignmentPage} {...assignmentLinks} fillHeight={false}
          columns={[{ key: "employee", header: "Employee" }, { key: "task", header: "Task" }, { key: "status", header: "Status" }]}
          rows={assignments.map(row => ({ id: row.id, cells: {
            employee: <Link className="font-medium hover:underline" href={"/employees/" + row.employeeId + "?month=" + selectedDay.slice(0, 7)}>{row.employee.fullName}</Link>,
            task: <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="min-w-0"><span className="font-medium">{row.taskType.name}</span>
                {row.cancelledAt && <p className="text-xs text-muted-foreground">Cancelled</p>}
                {row.notes && <p className="text-xs text-muted-foreground">{row.notes}</p>}
                {!row.rate.isZero() && <p className="text-xs text-muted-foreground">Historical rate {row.rate.toFixed(2)}%</p>}
              </div>
              {!row.cancelledAt && <div className="flex flex-wrap gap-1.5">
                {row.taskTypeId !== driverTaskId && <EmployeeActionDialog key={"edit-" + row.version} trigger="Edit" title="Edit assignment" description="Correct the assigned task. The change is recorded in the audit history." save={saveEmployeeAssignment} label="Save assignment">
                  <input type="hidden" name="id" value={row.id} /><input type="hidden" name="version" value={row.version} />
                  <input type="hidden" name="taskOnly" value="1" />
                  <AssignmentPicker id={"task-" + row.id} scope="task" initial={{ value: row.taskTypeId, label: row.taskType.name }} />
                  <TextField name="reason" label="Reason for task correction" maxLength={500} required />
                </EmployeeActionDialog>}
                <EmployeeActionDialog key={"cancel-" + row.version} trigger="Cancel" title="Cancel assignment" description={row.taskTypeId === driverTaskId ? "Original commission evidence remains. Review financial corrections separately." : "Actual sales and collections remain in history."} save={saveEmployeeAssignment} label="Cancel assignment">
                  <input type="hidden" name="id" value={row.id} /><input type="hidden" name="version" value={row.version} />
                  <input type="hidden" name="cancel" value="1" /><TextField name="reason" label="Cancellation reason" required maxLength={500} />
                </EmployeeActionDialog>
              </div>}
            </div>,
            status: row.cancelledAt ? "Cancelled" : "Assigned",
          } }))} />
    </div>
    <CopyAssignmentsDialog day={selectedDay} source={source ? dateText(source) : ""}>
      <form action="/employees/assignments" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="day" value={selectedDay} />
        <DateField name="source" label="Source date" initial={source ? dateText(source) : previous} />
        <Button type="submit" size="sm" variant="outline">Review copy</Button>
      </form>
      {source && <div className="space-y-2">
        <p className="rounded-lg bg-muted/40 p-2 text-sm">Review duties from <strong>{dateText(source)}</strong> for <strong>{selectedDay}</strong>. Existing assignments will be skipped; earnings and attendance history are not copied.</p>
        {copyRows.length === 0 ? <p className="text-xs">No active assignments on the source date.</p> : <>
          <ul className="list-inside list-disc space-y-1 text-xs">{copyRows.map(row => <li key={row.id}>
            {row.employee.fullName} · {row.taskType.name}
            {evidence.some(target => target.employeeId === row.employeeId && target.taskTypeId === row.taskTypeId) ? " · Skip existing record" : " · Create"}
            {row.taskTypeId === driverTaskId && driverRate &&
              !evidence.some(target => target.employeeId === row.employeeId && target.taskTypeId === row.taskTypeId) &&
              " · Driver commission " + formatSettlementMoney(driverRate)}
          </li>)}</ul>
          <EmployeeForm save={copyEmployeeAssignments} label="Copy assignments" confirm={"Copy the reviewed assignments to " + selectedDay + ". Existing assignments are preserved."}>
            <input type="hidden" name="source" value={dateText(source)} /><input type="hidden" name="day" value={selectedDay} />
            <input type="hidden" name="snapshot" value={JSON.stringify(copyRows.map(row => [row.id, row.version]))} />
          </EmployeeForm>
        </>}
      </div>}
    </CopyAssignmentsDialog>
    <section className="min-w-0 space-y-2">
      <h2 className="text-sm font-semibold">Attendance</h2>
      <DataTable {...attendancePage} {...attendanceLinks}
        columns={[{ key: "employee", header: "Employee" }, { key: "attendance", header: "Attendance" }, { key: "review", header: "Review" }]}
        rows={employees.map(employee => {
          const saved = attendance.find(row => row.employeeId === employee.id);
          const employed = withinEmployment(selectedDay, employee);
          const activity = employeeIds.includes(employee.id) || active.some(row => row.employeeId === employee.id);
          const override = saved?.resetAt ? undefined : saved?.status;
          const status = describeEmployeeAttendance(selectedDay, employee, activity, override);
          return { id: employee.id, cells: {
            employee: employee.fullName,
            attendance: employed && selectedDay <= collectionDay() ? <div className="min-w-40 space-y-1">
              <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${status.label === "Present" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : status.label === "Absent" ? "bg-rose-500/10 text-rose-700 dark:text-rose-300" : status.label === "In progress" ? "bg-sky-500/10 text-sky-700 dark:text-sky-300" : "bg-muted text-muted-foreground"}`}>{status.label}</span>
              <p className="text-xs text-muted-foreground">{status.manual ? "Manual override" : "Automatic"}</p>
              <AttendanceCorrection employeeId={employee.id} employeeName={employee.fullName} day={selectedDay}
                version={saved ? String(saved.version) : ""} status={override ?? ""} notes={override ? saved?.notes ?? "" : ""}
                canReset={Boolean(saved && override)} />
            </div> : <span className="text-xs text-muted-foreground">{status.label}</span>,
            review: status.conflict ? "Activity requires attendance review" : "—",
          } };
        })} />
    </section>
  </>;
}
