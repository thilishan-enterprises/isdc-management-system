import type { ReactNode } from "react";
import { PageWorkspace } from "@/components/layout/page-workspace";
import { VehicleNavigation } from "./vehicle-navigation";
import { RecordSelectionProvider } from "@/components/common/record-selection-provider";

export default function VehiclesLayout({ children }: { children: ReactNode }) {
  return <RecordSelectionProvider storageKey="vehicle-directory-selection">
    <PageWorkspace scrollMode="shell" header={<VehicleNavigation />}>
      <div className="min-w-0 space-y-3 has-[[data-directory-workspace]]:flex has-[[data-directory-workspace]]:min-h-0 has-[[data-directory-workspace]]:flex-1 has-[[data-directory-workspace]]:flex-col">{children}</div>
    </PageWorkspace>
  </RecordSelectionProvider>;
}
