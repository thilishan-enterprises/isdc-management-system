"use client";

import { ConfirmationDialog } from "@/components/common/confirmation-dialog";

type UnsavedChangesDialogProps = {
  open: boolean;
  onStay: () => void;
  onDiscard: () => void;
  discardLabel?: string;
  continueLabel?: string;
};

export function UnsavedChangesDialog({
  open,
  onStay,
  onDiscard,
  discardLabel = "Discard & Leave",
  continueLabel = "Stay on Page",
}: UnsavedChangesDialogProps) {
  return (
    <ConfirmationDialog
      open={open}
      title="Unsaved changes"
      description="You have unsaved changes on this page. If you leave now, your entered information will be lost."
      confirmLabel={discardLabel}
      cancelLabel={continueLabel}
      onCancel={onStay}
      onConfirm={onDiscard}
    />
  );
}
