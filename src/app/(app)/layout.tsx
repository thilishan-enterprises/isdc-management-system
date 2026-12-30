import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";
import { requireUser } from "@/lib/auth-guards";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { AppHeader } from "@/components/layout/app-header";
import { AppHeaderDetailsProvider } from "@/components/layout/app-header-details";
import { AppMain } from "@/components/layout/app-main";
import { UnsavedChangesGuard } from "@/components/common/unsaved-changes-guard";
import { ApplicationLayoutDiagnostics } from "@/components/layout/application-layout-diagnostics";
import type { AppRole } from "@/lib/navigation";
import { SessionMonitor } from "@/components/common/session-monitor";

type AppLayoutProps = {
  children: ReactNode;
};

function WorkspaceFallback() {
  return (
    <div
      className="flex min-h-svh items-center justify-center bg-background text-sm text-muted-foreground"
      role="status"
      aria-live="polite"
    >
      Loading Dashboard...
    </div>
  );
}

async function AuthenticatedWorkspace({ children }: AppLayoutProps) {
  await connection();

  const session = await requireUser();

  const role: AppRole = session.user.role === "ADMIN" ? "ADMIN" : "STAFF";

  const username = session.user.username ?? "User";

  return (
    <SidebarProvider className="h-svh min-h-0 overflow-hidden">
      <UnsavedChangesGuard>
        {session.user.timing && <SessionMonitor initial={session.user.timing} />}
        <ApplicationLayoutDiagnostics />
        <AppHeaderDetailsProvider>
          <AppSidebar role={role} username={username} />

          <SidebarInset data-app-scroll-container tabIndex={0} className="h-svh min-h-0 min-w-0 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">
            <AppHeader username={username} role={role} />

            <AppMain>{children}</AppMain>
          </SidebarInset>
        </AppHeaderDetailsProvider>
      </UnsavedChangesGuard>
    </SidebarProvider>
  );
}

export default function AppLayout({ children }: AppLayoutProps) {
  return (
    <Suspense fallback={<WorkspaceFallback />}>
      <AuthenticatedWorkspace>{children}</AuthenticatedWorkspace>
    </Suspense>
  );
}
