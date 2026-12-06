"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import { Button } from "@/components/ui/button";

export function CopyAssignmentsDialog({ day, source, children }: { day: string; source: string; children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(Boolean(source));
  function change(next: boolean) {
    setOpen(next);
    if (!next && source) router.replace("/employees/assignments?day=" + encodeURIComponent(day), { scroll: false });
  }
  return <Dialog.Root open={open} onOpenChange={change}>
    <Dialog.Trigger render={<Button size="sm" type="button" variant={source ? "outline" : "secondary"} />}>Copy from Date</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
      <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[min(90dvh,46rem)] w-[calc(100%-1.5rem)] max-w-2xl -translate-1/2 flex-col overflow-hidden rounded-xl border bg-background shadow-xl">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b p-4">
          <div><Dialog.Title className="font-semibold">Copy assignments</Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">Review duties to copy to {day}. Earnings and attendance are not copied.</Dialog.Description></div>
          <Dialog.Close render={<Button size="sm" type="button" variant="outline">Close</Button>} />
        </header>
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-4">{children}</div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
