"use client";

import { usePathname } from "next/navigation";
import { Boxes, History, Layers3, Package, Tags } from "lucide-react";
import { ModuleNavigation } from "@/components/common/module-navigation";

const sections = [
  ["/products", "Products", Package],
  ["/products/brands", "Brands", Tags],
  ["/products/categories", "Categories", Layers3],
  ["/products/movements", "Stock Movements", Boxes],
  ["/products/import/history", "Import History", History],
] as const;

export function InventoryNavigation() {
  const pathname = usePathname();
  const active = sections.find(([href]) => href !== "/products" && pathname.startsWith(href))?.[0];
  return <ModuleNavigation label="Inventory views" destinations={sections} active={active ?? "/products"} />;
}
