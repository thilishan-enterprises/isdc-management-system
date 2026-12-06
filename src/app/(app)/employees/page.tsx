import { Suspense } from "react";
import Link from "next/link";
import { DataTable } from "@/components/common/data-table";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { buttonVariants } from "@/components/ui/button";
import { prisma } from "@/lib/prisma";
import { employeeWhere } from "@/lib/employee-views";
import { dateLabel, dateText } from "@/lib/employee-dates";
import { collectionDay } from "@/lib/collection-money";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { directoryLinks, directoryWindow } from "@/lib/directory-pagination";
import { DirectoryContent } from "@/components/layout/page-workspace";
import { EmployeeSelection, ExportLinks } from "./selection";
import { EmployeeLoading } from "./loading-state";

type EmployeesPageProps = { searchParams: Promise<{ q?: string; page?: string; size?: string }> };

export default function EmployeesPage(props: EmployeesPageProps) {
  return (
    <Suspense fallback={<EmployeeLoading label="Loading employees" />}>
      <EmployeesPageContent {...props} />
    </Suspense>
  );
}

async function EmployeesPageContent({ searchParams }: EmployeesPageProps) {
  await connection();
  await requireAdmin();
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.slice(0, 100) : "";
  const where = employeeWhere(q);
  const window = directoryWindow(params, await prisma.employee.count({ where }));
  const links = directoryLinks("/employees", { ...params, q });
  const back = links.pageHref(window.page);
  const rows = await prisma.employee.findMany({ where, orderBy: [{ fullName: "asc" }, { id: "asc" }],
    skip: window.skip, take: window.take });
  return <DirectoryContent>
    <DataTableToolbar standalone fullWidthMobileSearch searchPlaceholder="Name, NIC, mobile or employee ID" actions={<>
      <Link className={buttonVariants({ size: "sm" })} href={"/employees/new?" + new URLSearchParams({ back })}>Add Employee</Link>
      <ExportLinks scope="directory" filters={{ q }} />
    </>} />
    <DataTable {...window} {...links} fillHeight
      selectable selectionScope="catalogue" selectionContent={<EmployeeSelection back={back} />}
      nowrap columns={[
        { key: "employee", header: "Employee" }, { key: "nic", header: "NIC" }, { key: "mobile", header: "Primary mobile" },
        { key: "joined", header: "Joining date" }, { key: "status", header: "Status" },
      ]}
      rows={rows.map(employee => {
        const detail = "/employees/" + employee.id + "?" + new URLSearchParams({ back });
        return { id: employee.id, href: detail, cells: {
          employee: <><Link className="font-semibold hover:underline" href={detail}>{employee.fullName}</Link>
            <p className="text-muted-foreground">{employee.id}</p></>,
          nic: employee.nic ?? "Not recorded", mobile: employee.mobile ?? "Not recorded", joined: dateLabel(employee.joiningDate),
          status: employee.resignationDate && dateText(employee.resignationDate) < collectionDay() ? "Resigned" : employee.isActive ? "Active" : "Inactive",
        } };
      })} />
  </DirectoryContent>;
}
