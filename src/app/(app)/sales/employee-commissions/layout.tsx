import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { EmployeeNavigation } from "../../employees/navigation";
import { requireUser } from "@/lib/auth-guards";

export default function EmployeeCommissionsLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p role="status" className="p-3 text-sm text-muted-foreground">Loading Employees…</p>}>
    <Workspace>{children}</Workspace>
  </Suspense>;
}

async function Workspace({ children }: { children: ReactNode }) {
  await connection();
  const { user } = await requireUser();
  return <PageWorkspace scrollMode="shell" header={<EmployeeNavigation role={user.role === "ADMIN" ? "ADMIN" : "STAFF"} />}>
    {children}
  </PageWorkspace>;
}
