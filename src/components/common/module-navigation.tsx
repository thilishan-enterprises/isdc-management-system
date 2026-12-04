import type { LucideIcon } from "lucide-react";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";

export type ModuleDestination = readonly [href: string, label: string, icon: LucideIcon];

export function ModuleNavigation({ label, destinations, active }: {
  label: string;
  destinations: readonly ModuleDestination[];
  active: string;
}) {
  return <nav aria-label={label} className="flex flex-wrap gap-x-3 gap-y-1 border-b border-border px-1">
    {destinations.map(([href, title, Icon]) => (
      <UnsavedChangesLink key={href} href={href} aria-current={href === active ? "page" : undefined}
        className={`inline-flex min-h-9 items-center gap-1.5 border-b-2 px-1.5 text-xs font-medium transition-colors hover:text-primary ${href === active ? "border-primary text-primary" : "border-transparent text-muted-foreground"}`}>
        <Icon className="size-3.5" aria-hidden="true" />{title}
      </UnsavedChangesLink>
    ))}
  </nav>;
}
