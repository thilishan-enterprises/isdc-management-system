"use client";

import { useRef, type ReactNode, type RefObject } from "react";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { AlertTriangle, CircleCheck, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ConfirmationDialogProps = {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  pending?: boolean;
  confirmDisabled?: boolean;
  cancelDisabled?: boolean;
  pendingLabel?: string;
  finalFocus?: RefObject<HTMLElement | null>;
  compact?: boolean;
  dismissible?: boolean;
  hideCancel?: boolean;
  confirmClassName?: string;
  tone?: "destructive" | "neutral";
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
};

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  pending = false,
  confirmDisabled = false,
  cancelDisabled = false,
  pendingLabel = "Please wait...",
  finalFocus,
  compact = false,
  dismissible = true,
  hideCancel = false,
  confirmClassName,
  tone = "destructive",
  onConfirm,
  onCancel,
  children,
}: ConfirmationDialogProps) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && dismissible && !pending && !cancelDisabled) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0 motion-reduce:animate-none" />
        <AlertDialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4">
          <AlertDialog.Popup
            initialFocus={cancelDisabled || hideCancel ? confirmButtonRef : cancelButtonRef}
            finalFocus={finalFocus}
            className={cn("w-full max-w-md overflow-hidden rounded-xl border border-border bg-background outline-none data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 motion-reduce:animate-none",
              compact ? "flex max-h-[calc(100dvh-2rem)] flex-col shadow-lg" : "shadow-2xl")}
          >
            <div className={cn("flex items-start justify-between gap-3 border-b border-border/70", compact ? "shrink-0 p-3 sm:p-4" : "px-5 py-4")}>
              <div className="flex min-w-0 items-center gap-3">
                <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", tone === "neutral" ? "bg-primary/10 text-primary" : "bg-destructive/10 text-destructive")}>
                  {tone === "neutral" ? <CircleCheck className="size-5" aria-hidden="true" /> : <AlertTriangle className="size-5" aria-hidden="true" />}
                </div>
                <div className="min-w-0">
                  <AlertDialog.Title className="text-base font-semibold">
                    {title}
                  </AlertDialog.Title>
                </div>
              </div>

              {dismissible && <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onCancel}
                disabled={pending || cancelDisabled}
                aria-label="Close dialog"
                className="-mr-1 -mt-1"
              >
                <X className="size-4" />
              </Button>}
            </div>

            <div className={cn(compact ? "min-h-0 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-4" : "space-y-4 p-5")}>
              {description && (
                <AlertDialog.Description className="text-xs leading-5 text-muted-foreground">
                  {description}
                </AlertDialog.Description>
              )}
              {children}
            </div>

            <div className={cn("flex flex-wrap justify-end gap-2 border-t border-border/70", compact ? "shrink-0 bg-muted/30 p-3 sm:p-4" : "px-5 py-4")}>
              {!hideCancel && <Button
                ref={cancelButtonRef}
                type="button"
                variant="outline"
                size={compact ? "default" : "lg"}
                onClick={onCancel}
                disabled={pending || cancelDisabled}
              >
                {cancelLabel}
              </Button>}
              <Button
                ref={confirmButtonRef}
                type="button"
                variant={tone === "neutral" ? "default" : "destructive"}
                size={compact ? "default" : "lg"}
                className={confirmClassName}
                onClick={onConfirm}
                disabled={pending || confirmDisabled}
              >
                {pending && <Loader2 className="size-4 animate-spin" />}
                {pending ? pendingLabel : confirmLabel}
              </Button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Viewport>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
