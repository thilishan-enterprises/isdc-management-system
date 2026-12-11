"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AppMonthPicker } from "@/components/common/app-month-picker";
import { DataTableToolbar } from "@/components/common/data-table-toolbar";
import { PageStats, PageStatsToolbarToggle } from "@/components/common/page-stats";
import { StatCard } from "@/components/dashboard/stat-card";
import { Banknote, CarFront, Clock3, Wrench } from "lucide-react";

export function VehicleOverviewControls({ month, active, assignedToday, attention, expenses }: {
  month: string; active: number; assignedToday: number; attention: number; expenses: string;
}) {
  const params = useSearchParams();
  const [visible, setVisible] = useState(true);
  const inactive = params.get("inactive") === "1";
  return <>
    <DataTableToolbar standalone searchable={false} advancedFiltersPlacement="leading" leading={<AppMonthPicker value={month} label="Expense and assignment period" />} filters={[
      { name: "inactive", label: "Inactive vehicles", value: inactive ? "1" : "", placeholder: "Include inactive vehicles", options: [{ value: "1", label: "Include inactive" }], advanced: true },
    ]} actions={<><Link className="inline-flex h-8 items-center justify-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90" href="/vehicles/new">Register Vehicle</Link><PageStatsToolbarToggle visible={visible} onVisibleChange={setVisible} /></>} />
    <PageStats visible={visible} showToggle={false} columns={4}>
      <StatCard title="Active vehicles" value={active.toLocaleString("en-LK")} description="Currently available in the fleet" icon={<CarFront className="size-5" />} tone="blue" />
      <StatCard title="Assigned today" value={assignedToday.toLocaleString("en-LK")} description="Vehicles with an active driver day" icon={<Clock3 className="size-5" />} tone="violet" />
      <StatCard title="Maintenance attention" value={attention.toLocaleString("en-LK")} description="Overdue or due in the next 7 days" icon={<Wrench className="size-5" />} tone="amber" />
      <StatCard title="Recorded expenses" value={expenses} description="Known costs for the selected month" icon={<Banknote className="size-5" />} tone="emerald" />
    </PageStats>
  </>;
}
