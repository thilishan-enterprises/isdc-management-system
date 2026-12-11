"use client";

import { usePathname } from "next/navigation";
import { CarFront, ClipboardList, Wrench } from "lucide-react";
import { ModuleNavigation, type ModuleDestination } from "@/components/common/module-navigation";

const tabs: readonly ModuleDestination[] = [
  ["/vehicles", "Overview", CarFront],
  ["/vehicles/directory", "Vehicle Directory", ClipboardList],
  ["/vehicles/maintenance", "Maintenance", Wrench],
];

export function VehicleNavigation() {
  const pathname = usePathname();
  const active = pathname.includes("/maintenance") ? "/vehicles/maintenance"
    : pathname === "/vehicles" ? "/vehicles"
      : "/vehicles/directory";
  return <ModuleNavigation label="Vehicles" destinations={tabs} active={active} />;
}
