import { ArrowDownToLine, CalendarClock, History, Layers } from "lucide-react";
import { ModuleNavigation } from "@/components/common/module-navigation";

export const collectionTabs = [
  ["overview", "/collections", "Overview", ArrowDownToLine],
  ["due", "/collections?view=due", "Due & overdue", CalendarClock],
  ["payments", "/collections?view=payments", "Payment History", History],
  ["batches", "/collections?view=batches", "Batch History", Layers],
] as const;

const destinations = collectionTabs.map(([, href, label, icon]) => [href, label, icon] as const);

export function CollectionTabs({ view }: { view: string }) {
  const active = collectionTabs.find(([key]) => key === view)?.[1] ?? "/collections";
  return <ModuleNavigation label="Collections views" destinations={destinations} active={active} />;
}
