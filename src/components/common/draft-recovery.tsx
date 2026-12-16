"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { discardDraft, listDrafts } from "@/app/(app)/drafts/actions";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { Button } from "@/components/ui/button";
import { useUnsavedChangesGuard } from "@/components/common/unsaved-changes-guard";
import { draftDiscardedEvent, draftWarningEvent } from "@/hooks/use-user-draft";

const routes = { SALE: "/sales/new", CUSTOMER: "/customers/new", COLLECTION: "/collections", BATCH: "/collections/batch" };
const labels = { SALE: "New Sale Registration", CUSTOMER: "Customer Registration", COLLECTION: "Individual Collection", BATCH: "Batch Collection" };
type Row = NonNullable<Awaited<ReturnType<typeof listDrafts>>>[number];

export function DraftRecovery({ onClose, afterSignIn = false }: { onClose: () => void; afterSignIn?: boolean }) {
  const router = useRouter();
  const { requestNavigation } = useUnsavedChangesGuard();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [selected, setSelected] = useState<Row>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    window.addEventListener(draftWarningEvent, onClose);
    return () => window.removeEventListener(draftWarningEvent, onClose);
  }, [onClose]);
  useEffect(() => {
    let live = true;
    void listDrafts().then(result => {
      if (!live) return;
      if (result) setRows(result);
      else setError("Drafts could not be loaded.");
    }).catch(() => { if (live) setError("Drafts could not be loaded."); });
    return () => { live = false; };
  }, []);
  async function discard() {
    if (!selected) return;
    setPending(true);
    try {
      const result = await discardDraft({ id: selected.id, version: selected.version });
      if (result.ok) {
        setRows(current => current?.filter(row => row.id !== selected.id) ?? null);
        window.dispatchEvent(new CustomEvent(draftDiscardedEvent, { detail: selected.id }));
      }
      else {
        setRows(await listDrafts());
        setError("The draft changed or is no longer available. Review the refreshed list.");
      }
    } catch {
      setError("The draft could not be discarded. Try again.");
    } finally {
      setPending(false);
      setSelected(undefined);
    }
  }
  return <ConfirmationDialog open compact tone={selected ? "destructive" : "neutral"}
    title={selected ? "Discard draft?" : afterSignIn ? "Resume unfinished work" : "My Drafts"}
    description={selected ? "This removes the unfinished work from draft recovery." : "Resume a saved form or discard drafts you no longer need."}
    confirmLabel={selected ? "Discard draft" : afterSignIn ? "Continue to Dashboard" : "Done"}
    hideCancel={!selected} pending={pending}
    onConfirm={() => selected ? void discard() : onClose()}
    onCancel={() => selected ? setSelected(undefined) : onClose()}>
    {!selected && <>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!rows && !error && <p role="status" className="text-sm">Loading drafts…</p>}
      {rows?.length === 0 && !error && <p className="text-sm">You have no saved drafts.</p>}
      {rows?.map(row => {
        if (!Object.hasOwn(routes, row.workflow)) return null;
        const workflow = row.workflow as keyof typeof routes;
        return <div key={row.id} className="space-y-2 rounded-lg border px-3 py-2">
          <div className="break-words text-sm font-medium">
            {labels[workflow]}{row.mode === "MULTIPLE" ? " · Multiple Payments" : ""}{row.hint ? ` · Bill ${row.hint}` : ""}
          </div>
          <div className="text-xs text-muted-foreground">
            Saved {new Date(row.savedAt).toLocaleString()} · Expires {new Date(row.expiresAt).toLocaleDateString()}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => {
              const destination = `${routes[workflow]}?draft=${row.id}&revision=${row.version}${workflow === "COLLECTION" ? "&mode=record" : ""}`;
              onClose();
              requestNavigation(() => router.push(destination));
            }}>Resume</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setSelected(row)}>Discard</Button>
          </div>
        </div>;
      })}
    </>}
  </ConfirmationDialog>;
}
