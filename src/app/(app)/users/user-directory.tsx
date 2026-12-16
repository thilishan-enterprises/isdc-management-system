"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, Plus } from "lucide-react";
import { DataTable } from "@/components/common/data-table";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { PageStats, PageStatsToolbarToggle } from "@/components/common/page-stats";
import { RecordSelectionProvider } from "@/components/common/record-selection-provider";
import { DirectoryContent, PageWorkspace } from "@/components/layout/page-workspace";
import { AppHeaderDetails } from "@/components/layout/app-header-details";
import { Button } from "@/components/ui/button";
import { directoryLinks } from "@/lib/directory-pagination";
import { notify } from "@/lib/notify";
import { UserDetails } from "./user-details";
import { UserAccountDialog, type AccountOperation } from "./user-account-dialog";
import type { UserDetailsData, UserDirectoryData } from "./data";

const columns = [
  { key: "username", header: "Username" }, { key: "employee", header: "Employee" },
  { key: "role", header: "Role" }, { key: "status", header: "Status" },
  { key: "eligibility", header: "Sign-in access" },
];

export function UserDirectory({ data, reasons, auditActions }: {
  data: UserDirectoryData;
  reasons: readonly string[];
  auditActions: Record<string, string>;
}) {
  const router = useRouter();
  const [statsVisible, setStatsVisible] = useState(true);
  const [detail, setDetail] = useState<string>();
  const [operation, setOperation] = useState<{ kind: AccountOperation; account?: UserDetailsData["account"] }>();
  const stats = [
    ["Total users", data.stats.total], ["Active users", data.stats.active],
    ["Administrators", data.stats.admins], ["Inactive users", data.stats.inactive],
  ] as const;
  const links = directoryLinks("/users", Object.fromEntries(Object.entries(data.filters).filter(([, value]) => value)));
  const filters = [
    { name: "role", label: "Role", value: data.filters.role, options: [
      { value: "ADMIN", label: "Administrator" }, { value: "STAFF", label: "Staff" }] },
    { name: "accountStatus", label: "Account status", value: data.filters.accountStatus, options: [
      { value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }] },
    { name: "association", label: "Employee association", value: data.filters.association, advanced: true, options: [
      { value: "linked", label: "Linked" }, { value: "unlinked", label: "Unlinked" }] },
  ];
  return <PageWorkspace scrollMode="table">
    <AppHeaderDetails count={data.window.totalRows} countLabel={data.window.totalRows === 1 ? "user" : "users"} />
    <RecordSelectionProvider>
      <DirectoryContent>
        <PageStats columns={4} mobileColumns={2} showToggle={false} visible={statsVisible}>
          {stats.map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border bg-card p-2.5 sm:p-3">
            <p className="text-xs font-medium text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold tabular-nums">{value}</p>
            {label === "Active users" && <p className="text-[11px] text-muted-foreground">{data.stats.eligible} eligible for sign-in</p>}
          </div>)}
        </PageStats>
        <DataTableToolbar standalone compactFiltersOnMobile fullWidthMobileSearch searchPlaceholder="Search users or employees"
          filters={filters} actions={<>
            <Button size="sm" onClick={() => setOperation({ kind: "create" })}><Plus /> Add User</Button>
            <PageStatsToolbarToggle visible={statsVisible} onVisibleChange={setStatsVisible} />
          </>} />
        <DataTable columns={columns} rows={data.rows.map(row => ({ id: row.id, cells: {
          username: <span className="font-medium">{row.username}</span>,
          employee: row.employeeName ?? (row.role === "STAFF" ? "Legacy unlinked" : "Unlinked"),
          role: row.role === "ADMIN" ? "Administrator" : "Staff",
          status: <span className={row.isActive ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>{row.isActive ? "Active" : "Inactive"}</span>,
          eligibility: row.eligibility,
        } }))} fillHeight nowrap selectable selectionScope="catalogue" showExportSelected={false}
          onRowActivate={setDetail} selectionActions={[{ key: "view", label: "View user", icon: <Eye />, singleOnly: true, onClick: ids => setDetail(ids[0]) }]}
          page={data.window.page} pageSize={data.window.pageSize} totalRows={data.window.totalRows}
          {...links} emptyTitle="No users found" emptyDescription="Adjust the search or filters to find a user." />
      </DirectoryContent>
    </RecordSelectionProvider>
    {detail && !operation && <UserDetails key={detail} id={detail} actorId={data.actorId} auditActions={auditActions}
      onClose={() => setDetail(undefined)} onAction={(kind, account) => setOperation({ kind, account })} />}
    {operation && <UserAccountDialog operation={operation.kind} account={operation.account} reasons={reasons}
      onClose={() => setOperation(undefined)} onSaved={signInAgain => {
        setOperation(undefined);
        notify.success("Account changes saved.");
        if (signInAgain) window.location.replace("/login");
        else router.refresh();
      }} />}
  </PageWorkspace>;
}
