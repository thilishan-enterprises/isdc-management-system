"use client";

import { useState, type ReactNode } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmployeeForm, type Save } from "./forms";

export function EmployeeActionDialog({ trigger, title, description, save, label, children, confirm }: {
  trigger: string; title: string; description?: string; save: Save; label: string; children: ReactNode; confirm?: string;
}) {
  const [open, setOpen] = useState(false);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger render={<Button type="button" size="sm" variant="outline" />}>{trigger}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
      <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[min(90dvh,42rem)] w-[calc(100%-1.5rem)] max-w-xl -translate-1/2 flex-col overflow-hidden rounded-xl border bg-background shadow-xl">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b p-4">
          <div><Dialog.Title className="font-semibold">{title}</Dialog.Title>
            {description && <Dialog.Description className="mt-1 text-sm text-muted-foreground">{description}</Dialog.Description>}</div>
          <Dialog.Close render={<Button type="button" size="icon-sm" variant="ghost" aria-label="Close dialog"><X /></Button>} />
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
          {open && <EmployeeForm save={save} label={label} confirm={confirm} onSaved={() => setOpen(false)}>{children}</EmployeeForm>}
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
