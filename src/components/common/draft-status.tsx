"use client";

import { Button } from "@/components/ui/button";
import type { useUserDraft } from "@/hooks/use-user-draft";

export function DraftStatus({ draft }: { draft: ReturnType<typeof useUserDraft> }) {
  const text = draft.loading ? "Loading draft…" : draft.message ||
    (draft.saving ? "Saving draft…" : draft.clean ? `Draft saved at ${new Date(draft.savedAt!).toLocaleTimeString()}`
      : draft.dirty ? "Unsaved changes" : "");
  if (!text) return null;
  return <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
    <span role="status" aria-live="polite">{text}</span>
    {draft.conflict && <Button type="button" size="sm" variant="outline"
      onClick={draft.saveSeparate}>Save as Separate Draft</Button>}
    {draft.dirty && !draft.loading && !draft.conflict && <Button type="button" size="sm" variant="outline"
      disabled={draft.saving} onClick={() => void draft.save()}>{draft.message ? "Retry Save" : "Save Draft"}</Button>}
  </div>;
}
