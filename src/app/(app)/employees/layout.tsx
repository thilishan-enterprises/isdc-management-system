import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth-guards";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { RecordSelectionProvider } from "@/components/common/record-selection-provider";
import { EmployeeNavigation } from "./navigation";

export default function EmployeeLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">Loading employees…</p>}>
    <EmployeeWorkspace>{children}</EmployeeWorkspace>
  </Suspense>;
}

async function EmployeeWorkspace({ children }: { children: ReactNode }) {
  await connection();
  await requireAdmin();
  return <PageWorkspace scrollMode="shell" header={<EmployeeNavigation />}>
    <RecordSelectionProvider><div className="min-w-0 space-y-3 has-[[data-directory-workspace]]:flex has-[[data-directory-workspace]]:min-h-0 has-[[data-directory-workspace]]:flex-1 has-[[data-directory-workspace]]:flex-col">{children}</div></RecordSelectionProvider>
  </PageWorkspace>;
}
