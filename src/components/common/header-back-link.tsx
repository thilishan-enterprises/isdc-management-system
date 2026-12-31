import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { buttonVariants } from "@/components/ui/button";

export function HeaderBackLink({ href, children, label, compact, className }: {
  href: string; children: ReactNode; label?: string; compact?: boolean;
  className?: string;
}) {
  return <UnsavedChangesLink href={href} aria-label={label} className={`${buttonVariants({ size: "sm", variant: "outline" })} ${className ?? ""}`}>
    <ArrowLeft aria-hidden="true" />
    <span className={compact ? "hidden sm:inline" : undefined}>{children}</span>
  </UnsavedChangesLink>;
}
