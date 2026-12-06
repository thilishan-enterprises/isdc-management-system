"use client";
import { usePathname } from "next/navigation";
import { CalendarDays, ListChecks, Percent, Users } from "lucide-react";
import { ModuleNavigation } from "@/components/common/module-navigation";
import type { AppRole } from "@/lib/navigation";
const adminTabs = [
  ["/employees", "Employees", Users], ["/employees/assignments", "Daily Assignments", CalendarDays],
  ["/employees/tasks", "Task Types", ListChecks], ["/sales/employee-commissions", "Commissions", Percent],
] as const;
const staffTabs = [
  ["/sales/employee-commissions", "Commissions", Percent], ["/sales/product-commissions", "Product Commissions", Users],
] as const;
export function EmployeeNavigation({ role = "ADMIN" }: { role?: AppRole }) {
  const path = usePathname();
  const tabs = role === "ADMIN" ? adminTabs : staffTabs;
  const active = path.startsWith("/employees/assignments") ? "/employees/assignments"
    : path.startsWith("/employees/tasks") ? "/employees/tasks"
      : path.startsWith("/employees/commissions/settings") || path.startsWith("/employees/commissions") ? "/sales/employee-commissions"
        : path.startsWith("/sales/product-commissions") ? "/sales/product-commissions"
          : path.startsWith("/sales/employee-commissions") ? "/sales/employee-commissions" : "/employees";
  return <ModuleNavigation label="Employees" destinations={tabs} active={active} />;
}
