"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function DailyCommissionDialog({ day, closeHref, children }: { day: string; closeHref: string; children: ReactNode }) {
  const router = useRouter();
  const close = () => router.replace(closeHref, { scroll: false });
  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
      <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl -translate-1/2 flex-col overflow-hidden rounded-xl border bg-background shadow-lg">
        <header className="border-b p-4">
          <Dialog.Title className="font-semibold">Daily commission</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">{day}</Dialog.Description>
        </header>
        <div className="space-y-3 overflow-auto p-4 text-sm">{children}</div>
        <footer className="flex justify-end border-t p-3">
          <Button variant="outline" size="sm" type="button" onClick={close}>Close</Button>
        </footer>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
