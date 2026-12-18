"use client";

import { usePathname } from "next/navigation";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import Image from "next/image";

import { getNavigationForRole, type AppRole } from "@/lib/navigation";

type AppSidebarProps = {
  role: AppRole;
  username: string;
};

export function AppSidebar({ role, username }: AppSidebarProps) {
  const pathname = usePathname();
  const isSaleCancellation = /^\/sales\/[^/]+\/cancel\/?$/.test(pathname);
  const isEmployeeCommissionRoute =
    /^\/sales\/(employee-commissions|product-commissions)(?:\/|$)/.test(
      pathname,
    );
  const groups = getNavigationForRole(role);

  const initials =
    username
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "US";

  return (
    <Sidebar collapsible="icon" variant="sidebar">
      {/* Brand */}
      <SidebarHeader className="h-18 shrink-0 justify-center border-b border-border px-4 py-3 group-data-[collapsible=icon]:px-2.5">
        <div className="flex min-w-0 items-center gap-3 transition-[gap] duration-200 ease-out motion-reduce:transition-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0">
          <div className="relative size-10 shrink-0">
            <Image
              src="/images/logo.jpeg"
              alt="ISDC Manager Logo"
              fill
              sizes="40px"
              className="object-contain"
              priority
            />
          </div>

          <div className="grid min-w-0 max-w-48 flex-1 overflow-hidden transition-[max-width,opacity] duration-200 ease-out motion-reduce:transition-none group-data-[collapsible=icon]:max-w-0 group-data-[collapsible=icon]:opacity-0">
            <span className="truncate text-[14px] font-semibold tracking-tight text-sidebar-foreground">
              ISDC Manager
            </span>
            <span className="truncate text-[11px] font-medium text-muted-foreground">
              Installment Management
            </span>
          </div>
        </div>
      </SidebarHeader>

      {/* Navigation */}
      <SidebarContent className="gap-1 px-3 py-3.5 group-data-[collapsible=icon]:px-2.5">
        {groups.map((group) => {
          const groupTitle = group.title?.trim();

          return (
            <SidebarGroup
              key={group.items[0]?.href ?? groupTitle}
              className="px-0 py-1"
            >
              {groupTitle && (
                <SidebarGroupLabel className="h-7 overflow-hidden px-3 text-[10px] font-semibold uppercase tracking-[0.13em] text-muted-foreground/75 transition-[height,opacity] duration-150 ease-out motion-reduce:transition-none group-data-[collapsible=icon]:h-0 group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:opacity-0">
                  {groupTitle}
                </SidebarGroupLabel>
              )}

              <SidebarGroupContent>
                <SidebarMenu className="gap-1">
                  {group.items.map((item) => {
                    const Icon = item.icon;

                    const isEmployeesRoute =
                      /^\/employees(?:\/|$)/.test(pathname) ||
                      /^\/sales\/(employee-commissions|product-commissions)(?:\/|$)/.test(
                        pathname,
                      );
                    const isActive =
                      item.title === "Employees"
                        ? isEmployeesRoute
                        : pathname === item.href ||
                          (item.href !== "/dashboard" &&
                            !(
                              isEmployeeCommissionRoute &&
                              item.href === "/sales"
                            ) &&
                            !(isSaleCancellation && item.href === "/sales") &&
                            pathname.startsWith(`${item.href}/`));

                    return (
                      <SidebarMenuItem
                        key={item.href}
                        className={
                          item.visuallySeparated ? "my-1.5" : undefined
                        }
                      >
                        <SidebarMenuButton
                          render={<UnsavedChangesLink href={item.href} prefetch={item.href === "/users" ? false : undefined} />}
                          isActive={isActive}
                          aria-label={item.title}
                          aria-current={isActive ? "page" : undefined}
                          tooltip={item.title}
                          className="
                          relative h-10 rounded-lg px-3
                          text-[13px] font-medium
                          text-sidebar-foreground/80
                          transition-[background-color,color,transform] duration-150 ease-out motion-reduce:transition-none
                          before:pointer-events-none before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-primary before:opacity-0 before:transition-opacity before:duration-150 motion-reduce:before:transition-none
                          hover:translate-x-0.5 hover:bg-sidebar-accent/75
                          hover:text-sidebar-accent-foreground
                          data-[active=true]:bg-primary/10
                          data-[active=true]:font-semibold
                          data-[active=true]:text-primary
                          data-[active=true]:before:opacity-100 data-[active=true]:hover:translate-x-0
                          group-data-[collapsible=icon]:hover:translate-x-0
                          [&>svg]:size-[18px]
                          [&>svg]:shrink-0
                          [&>svg]:transition-colors [&>svg]:duration-150 motion-reduce:[&>svg]:transition-none
                        "
                        >
                          <Icon aria-hidden="true" />
                          <span>{item.title}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>

      {/* User profile */}
      <SidebarFooter className="border-t border-sidebar-border/70 p-3">
        <div className="flex min-w-0 items-center gap-3 rounded-xl px-2 py-2 transition-[gap] duration-200 ease-out motion-reduce:transition-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full border border-sidebar-border bg-sidebar-accent text-[11px] font-semibold text-sidebar-foreground">
            {initials}
          </div>

          <div className="grid min-w-0 max-w-40 flex-1 overflow-hidden transition-[max-width,opacity] duration-200 ease-out motion-reduce:transition-none group-data-[collapsible=icon]:max-w-0 group-data-[collapsible=icon]:opacity-0">
            <span className="truncate text-[13px] font-semibold text-sidebar-foreground">
              {username}
            </span>
            <span className="truncate text-[11px] text-muted-foreground">
              {role === "ADMIN" ? "Administrator" : "Staff member"}
            </span>
          </div>
        </div>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
