import { Suspense } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { DataTable } from "@/components/common/data-table";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { TextField } from "../forms";
import { EmployeeActionDialog } from "../action-dialog";
import { saveEmployeeTask } from "../actions";
import { ExportLinks } from "../selection";
import { directoryLinks, directoryWindow } from "@/lib/directory-pagination";
import { DirectoryContent } from "@/components/layout/page-workspace";
import { EmployeeLoading } from "../loading-state";

type TaskTypesProps = { searchParams: Promise<{ q?: string; page?: string; size?: string }> };

export default function TaskTypes(props: TaskTypesProps) {
  return (
    <Suspense fallback={<EmployeeLoading label="Loading task types" />}>
      <TaskTypesContent {...props} />
    </Suspense>
  );
}

async function TaskTypesContent({ searchParams }: TaskTypesProps) {
  await connection();
  await requireAdmin();
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.slice(0, 100) : "";
  const where = { name: { contains: q, mode: "insensitive" as const } };
  const window = directoryWindow(params, await prisma.employeeTaskType.count({ where }));
  const links = directoryLinks("/employees/tasks", { ...params, q });
  const tasks = await prisma.employeeTaskType.findMany({ where,
    orderBy: [{ name: "asc" }, { id: "asc" }], skip: window.skip, take: window.take });
  return <DirectoryContent>
    <DataTableToolbar standalone searchPlaceholder="Search task types" actions={<>
      <EmployeeActionDialog trigger="Add task type" title="Add task type" description="Create a reusable duty for daily assignments." save={saveEmployeeTask} label="Create task type">
        <TextField name="name" label="Task name" maxLength={100} required />
        <TextField name="description" label="Description" maxLength={500} />
      </EmployeeActionDialog>
      <ExportLinks scope="tasks" filters={{ q }} />
    </>} />
    <DataTable {...window} {...links} fillHeight
      columns={[{ key: "task", header: "Task type" }, { key: "description", header: "Description" }, { key: "status", header: "Status" }]}
      rows={tasks.map(task => ({ id: task.id, cells: {
        task: <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{task.name}</span>
          <div className="flex flex-wrap gap-1.5">
            <EmployeeActionDialog key={"edit-" + task.version} trigger="Edit" title="Edit task type" save={saveEmployeeTask} label="Save task type">
              <input type="hidden" name="id" value={task.id} /><input type="hidden" name="version" value={task.version} />
              <TextField name="name" label="Task name" initial={task.name} maxLength={100} required />
              <TextField name="description" label="Description" initial={task.description} maxLength={500} />
            </EmployeeActionDialog>
            <EmployeeActionDialog key={"status-" + task.version} trigger={task.isActive ? "Deactivate" : "Activate"} title={task.isActive ? "Deactivate task type" : "Activate task type"}
              description="Existing assignments and history are preserved." save={saveEmployeeTask} label={task.isActive ? "Deactivate task type" : "Activate task type"}>
              <input type="hidden" name="id" value={task.id} /><input type="hidden" name="version" value={task.version} />
              <input type="hidden" name="name" value={task.name} /><input type="hidden" name="toggle" value="1" />
              <TextField name="reason" label="Reason" required maxLength={500} />
            </EmployeeActionDialog>
          </div>
        </div>,
        description: task.description || "—", status: task.isActive ? "Active" : "Inactive",
      } }))} />
  </DirectoryContent>;
}
