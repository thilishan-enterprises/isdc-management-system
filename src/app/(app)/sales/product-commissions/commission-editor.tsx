"use client";

import { useActionState, useEffect, useState } from "react";
import { updateProductCommission } from "../../employees/commissions/product-actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@base-ui/react/dialog";
import { AppInput } from "@/components/common/app-input";

type Props = { productId: string; variantId: string; label: string; value: string; version: string };

export function CommissionEditor(props: Props) {
  const [open, setOpen] = useState(false);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger render={<Button variant="outline" size="sm" type="button" />}>
      {props.label} · {props.value ? "LKR " + props.value : "Not configured"}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
      <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-1/2 gap-3 overflow-auto rounded-xl border bg-background p-4 shadow-lg">
        <Dialog.Title className="font-semibold">Edit sales commission</Dialog.Title>
        <Dialog.Description className="text-sm text-muted-foreground">{props.label}. Leave the amount blank if it is unknown. This change applies to future postings.</Dialog.Description>
        {open && <CommissionForm {...props} onSaved={() => setOpen(false)} />}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

function CommissionForm({ productId, variantId, version, value, onSaved }: Props & { onSaved: () => void }) {
  const [commission, setCommission] = useState(value);
  const [reason, setReason] = useState("");
  const [state, action, pending] = useActionState<{ error?: string; success?: boolean }, FormData>(
    async (_, form) => updateProductCommission(form), {},
  );
  useEffect(() => {
    if (state.success) onSaved();
  }, [state.success, onSaved]);
  return <form action={action} className="grid gap-3">
    <input type="hidden" name="productId" value={productId} />
    <input type="hidden" name="variantId" value={variantId} />
    <input type="hidden" name="version" value={version} />
    <label className="grid gap-1 text-sm">Commission per unit (LKR)
      <AppInput name="commission" inputMode="decimal" value={commission} onChange={event => setCommission(event.target.value)} maxLength={15} />
    </label>
    <label className="grid gap-1 text-sm">Reason
      <AppInput name="reason" value={reason} onChange={event => setReason(event.target.value)} required minLength={5} maxLength={1000} />
    </label>
    {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
    <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save commission"}</Button>
  </form>;
}
