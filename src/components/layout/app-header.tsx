"use client";

import { Suspense, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRight, KeyRound, LogOut, Unplug } from "lucide-react";
import { signOut } from "next-auth/react";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import type { AppRole } from "@/lib/navigation";
import { getAppHeaderMetadata } from "@/lib/app-header-metadata";
import { useAppHeaderDetails } from "@/components/layout/app-header-details";
import {
  UnsavedChangesLink,
  useUnsavedChangesGuard,
} from "@/components/common/unsaved-changes-guard";
import { announceSignOut } from "@/components/common/session-monitor";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { signOutAllDevices } from "@/app/(app)/account-actions";
import { notify } from "@/lib/notify";
import { DraftRecovery } from "@/components/common/draft-recovery";

function SignInDraftRecovery() {
  const params = useSearchParams();
  const path = usePathname();
  if (path !== "/dashboard" || params.get("recoverDrafts") !== "1") return null;
  return (
    <DraftRecovery
      afterSignIn
      onClose={() => window.history.replaceState(null, "", "/dashboard")}
    />
  );
}

type AppHeaderProps = {
  username: string;
  role: AppRole;
};

export function AppHeader({ username, role }: AppHeaderProps) {
  const { requestNavigation } = useUnsavedChangesGuard();
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const pathname = usePathname();
  const pageDetails = useAppHeaderDetails(pathname);
  const metadata = getAppHeaderMetadata(pathname);
  const title = pageDetails?.title ?? metadata.title;
  const subtitle = pageDetails?.subtitle ?? metadata.subtitle;

  const initials =
    username
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "US";

  async function performSignOut() {
    await signOut({ redirect: false });
    announceSignOut();
  }

  function handleSignOut() {
    requestNavigation(performSignOut);
  }

  async function revokeSessions() {
    if (revoking) return;
    setRevoking(true);
    try {
      const result = await signOutAllDevices();
      if (result.ok) announceSignOut();
      else notify.error(result.message);
    } catch {
      notify.error(
        "Sign-out could not be confirmed. Check whether your session is still active.",
      );
    } finally {
      setRevoking(false);
      setRevokeOpen(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 flex h-18 shrink-0 items-center gap-2.5 border-b border-border/80 bg-background/95 px-3 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/85 sm:gap-3 sm:px-4 md:px-6">
      <SidebarTrigger className="size-10 rounded-lg border border-transparent text-muted-foreground transition-colors hover:border-border/70 hover:bg-muted hover:text-foreground motion-reduce:transition-none" />

      <Separator
        orientation="vertical"
        className="mx-0.5 h-6 opacity-70 sm:mx-1"
      />

      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-lg font-semibold tracking-tight text-foreground">
            {title}
          </h1>

          {typeof pageDetails?.count === "number" && (
            <span className="inline-flex max-w-[38vw] shrink-0 items-center truncate rounded-md border border-border/60 bg-muted/70 px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground sm:max-w-none sm:px-2.5 sm:py-1 sm:text-xs">
              {pageDetails.count.toLocaleString("en-LK")}{" "}
              {pageDetails.countLabel}
            </span>
          )}
        </div>

        {subtitle && (
          <p className="hidden truncate text-xs text-muted-foreground sm:block">
            {subtitle}
          </p>
        )}
      </div>

      <ThemeToggle />

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              className="h-10 gap-2 px-2"
              aria-label="Open account menu"
            />
          }
        >
          <Avatar className="size-8">
            <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
              {initials}
            </AvatarFallback>
          </Avatar>
          <span className="hidden max-w-32 truncate text-sm font-medium sm:inline">
            {username}
          </span>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="font-normal">
              <div className="flex flex-col gap-1">
                <span className="truncate text-sm font-medium">{username}</span>
                <span className="text-xs text-muted-foreground">
                  {role === "ADMIN" ? "Administrator" : "Staff member"}
                </span>
              </div>
            </DropdownMenuLabel>

            <DropdownMenuSeparator />

            <DropdownMenuItem onClick={() => setDraftsOpen(true)}>
              My Drafts
            </DropdownMenuItem>

            <DropdownMenuItem
              render={
                <UnsavedChangesLink href="/change-password" prefetch={false} />
              }
            >
              <KeyRound aria-hidden="true" />
              Change password
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => requestNavigation(() => setRevokeOpen(true))}
            >
              <Unplug aria-hidden="true" />
              Sign out of all devices
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            <DropdownMenuItem variant="destructive" onClick={handleSignOut}>
              <LogOut aria-hidden="true" />
              Sign out
              <ChevronRight className="ml-auto size-4" aria-hidden="true" />
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {draftsOpen && <DraftRecovery onClose={() => setDraftsOpen(false)} />}
      <Suspense fallback={null}>
        {!draftsOpen && <SignInDraftRecovery />}
      </Suspense>
      <ConfirmationDialog
        open={revokeOpen}
        title="Sign out of all devices"
        description="All sessions for your account will end, including this browser. You will need to sign in again."
        confirmLabel="Sign out of all devices"
        pending={revoking}
        onConfirm={() => void revokeSessions()}
        onCancel={() => setRevokeOpen(false)}
      />
    </header>
  );
}
