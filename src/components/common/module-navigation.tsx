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
        className={`relative inline-flex min-h-9 items-center gap-1.5 px-1.5 text-xs font-medium transition-colors duration-150 hover:text-primary motion-reduce:transition-none after:pointer-events-none after:absolute after:inset-x-1.5 after:bottom-0 after:h-0.5 after:origin-center after:scale-x-0 after:rounded-full after:bg-primary after:opacity-0 after:transition-[transform,opacity] after:duration-150 after:content-[''] motion-reduce:after:transition-none ${href === active ? "text-primary after:scale-x-100 after:opacity-100" : "text-muted-foreground"}`}>
        <Icon className="size-3.5" aria-hidden="true" />{title}
      </UnsavedChangesLink>
    ))}
  </nav>;
}
