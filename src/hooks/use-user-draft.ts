"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { discardDraft, loadDraft } from "@/app/(app)/drafts/actions";
import { draftPayloadVersion, type DraftWorkflow } from "@/lib/draft-payload";
import type { DraftFailure, DraftRef, saveUserDraft } from "@/lib/user-drafts";

export const draftWarningEvent = "isdc-draft-warning";
export const draftStatusEvent = "isdc-draft-status";
export const draftDiscardedEvent = "isdc-draft-discarded";

export type DraftRestoreContext = { isCurrent: () => boolean };

const messages = {
  unavailable: "This draft is no longer available. Open My Drafts to review your saved work.",
  expired: "This draft has expired.",
  conflict: "Draft conflict. Another tab saved a newer version. Open My Drafts to review it.",
  invalid: "The current form exceeds draft limits or contains unsupported values.",
  capacity: "You have 20 active drafts. Resume or discard one from My Drafts to make space.",
  session: "Your session has ended. Sign in again to recover saved work.",
  network: "Changes not saved. Retry when the connection is available.",
};

function serialize(value: unknown) {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
    return Object.fromEntries(Object.entries(entry).sort(([left], [right]) => left.localeCompare(right)));
  });
}

function replaceDraftUrl(id?: string) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("draft", id);
  else {
    url.searchParams.delete("draft");
    url.searchParams.delete("revision");
  }
  window.history.replaceState(null, "", url);
}

async function storeDraft(ref: DraftRef, workflow: DraftWorkflow, payload: string) {
  const response = await fetch("/api/drafts", {
    method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
    body: JSON.stringify({ ...ref, workflow, schemaVersion: draftPayloadVersion, payload: JSON.parse(payload) }),
  });
  return await response.json() as Awaited<ReturnType<typeof saveUserDraft>> | { ok: false; reason: DraftFailure | "network" };
}

export function useUserDraft<T>(
  workflow: DraftWorkflow, payload: T, meaningful: boolean,
  restore: (payload: T, context: DraftRestoreContext) => void | Promise<void>,
  options: { skipRestoreOnReload?: () => boolean | undefined; restoreTimeoutMs?: number } = {},
) {
  const params = useSearchParams();
  const id = params.get("draft");
  const requestedRevision = Number(params.get("revision") ?? 0);
  const initialNavigationIsReload = useRef(typeof window !== "undefined" &&
    performance.getEntriesByType("navigation").some((entry) => (entry as PerformanceNavigationTiming).type === "reload"));
  const reloadRestoreDecisionMade = useRef(false);
  const skippedReloadDraftId = useRef<string | null>(null);
  const skipRestoreOnReload = options.skipRestoreOnReload;
  const restoreTimeoutMs = options.restoreTimeoutMs;
  const serialized = serialize(payload);
  const current = useRef({ serialized, meaningful, restore });
  const completedPayload = useRef<string | null>(null);
  useEffect(() => {
    current.current = { serialized, meaningful, restore };
    if (completedPayload.current !== serialized) completedPayload.current = null;
  });
  const identity = useRef<DraftRef | null>(null);
  const acknowledged = useRef("");
  const inFlight = useRef<Promise<void> | null>(null);
  const uncertainSave = useRef<string | null>(null);
  const blocked = useRef(false);
  const generation = useRef(0);
  const [saved, setSaved] = useState<{ contents: string; at: Date }>();
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(!!id);
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const rejectedFirstSave = useRef(false);

  const invalidate = useCallback(() => { generation.current++; }, []);
  useEffect(() => invalidate, [invalidate]);

  useEffect(() => {
    if (!id) {
      reloadRestoreDecisionMade.current = true;
      return;
    }
    if (identity.current?.id === id && identity.current.version >= Math.max(1, requestedRevision) &&
      !blocked.current) return;
    if (skippedReloadDraftId.current === id) {
      setLoading(false);
      return;
    }
    if (!reloadRestoreDecisionMade.current) {
      const reloadDecision = initialNavigationIsReload.current ? skipRestoreOnReload?.() : false;
      // Registration identity comes from sessionStorage and may hydrate after this
      // effect's first render. Keep the draft URL intact until its marker is checked.
      if (reloadDecision === undefined) return;
      reloadRestoreDecisionMade.current = true;
      if (reloadDecision) {
        skippedReloadDraftId.current = id;
        setLoading(false);
        replaceDraftUrl();
        return;
      }
    }
    let live = true;
    const restoreGeneration = ++generation.current;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    blocked.current = true;
    identity.current = null;
    acknowledged.current = "";
    uncertainSave.current = null;
    void (async () => {
      setLoading(true);
      setSaving(false);
      setSaved(undefined);
      setMessage("");
      setConflict(false);
      let timeoutPromise: Promise<never> | undefined;
      if (restoreTimeoutMs && restoreTimeoutMs > 0) {
        timeoutPromise = new Promise<never>((_resolve, reject) => {
          timeoutId = setTimeout(() => {
            live = false;
            if (generation.current === restoreGeneration) generation.current++;
            identity.current = null;
            acknowledged.current = "";
            blocked.current = false;
            setMessage(messages.network);
            setLoading(false);
            reject(new Error("Draft restore timed out"));
          }, restoreTimeoutMs);
        });
      }
      try {
        const restoreWork = async () => {
          const draft = await loadDraft(id, workflow);
          if (!live || generation.current !== restoreGeneration) return;
          if (!draft) {
            blocked.current = false;
            identity.current = null;
            acknowledged.current = "";
            setMessage(messages.unavailable);
            return;
          }
          const contents = serialize(draft.payload);
          await current.current.restore(draft.payload as T, {
            isCurrent: () => live && generation.current === restoreGeneration,
          });
          if (!live || generation.current !== restoreGeneration) return;
          identity.current = { id, version: draft.version };
          acknowledged.current = contents;
          setSaved({ contents, at: draft.savedAt });
          blocked.current = false;
        };
        const work = restoreWork();
        if (timeoutPromise) await Promise.race([work, timeoutPromise]);
        else await work;
      } catch {
        if (live) {
          blocked.current = false;
          identity.current = null;
          acknowledged.current = "";
          setMessage(messages.network);
        }
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; if (timeoutId) clearTimeout(timeoutId); invalidate(); };
  }, [id, invalidate, requestedRevision, restoreTimeoutMs, skipRestoreOnReload, workflow]);

  const save = useCallback(async () => {
    const epoch = generation.current;
    if (inFlight.current) await inFlight.current;
    if (generation.current !== epoch) return;
    const { serialized: latest, meaningful } = current.current;
    const serialized = uncertainSave.current ?? latest;
    if (blocked.current || (!meaningful && !identity.current) ||
        acknowledged.current === serialized || completedPayload.current === serialized) return;
    if (inFlight.current) return inFlight.current;
    const ref = identity.current ?? { id: crypto.randomUUID(), version: 0 };
    identity.current = ref;
    const request = (async () => {
      setSaving(true);
      setMessage("");
      try {
        const result = await storeDraft(ref, workflow, serialized);
        if (generation.current !== epoch) return;
        if (!result.ok) {
          uncertainSave.current = result.reason === "network" ? serialized : null;
          rejectedFirstSave.current = ref.version === 0 && ["invalid", "capacity"].includes(result.reason);
          setMessage(messages[result.reason]);
          setConflict(result.reason === "conflict");
          if (["unavailable", "expired", "conflict", "session"].includes(result.reason)) blocked.current = true;
          return;
        }
        acknowledged.current = serialized;
        uncertainSave.current = null;
        rejectedFirstSave.current = false;
        identity.current = { id: result.draft.id, version: result.draft.version };
        setSaved({ contents: serialized, at: result.draft.savedAt });
        if (new URL(window.location.href).searchParams.get("draft") !== result.draft.id) replaceDraftUrl(result.draft.id);
      } catch {
        if (generation.current === epoch) {
          uncertainSave.current = serialized;
          setMessage(messages.network);
        }
      } finally {
        inFlight.current = null;
        if (generation.current === epoch) setSaving(false);
      }
    })();
    inFlight.current = request;
    await request;
  }, [workflow]);

  const clean = saved?.contents === serialized;
  const dirty = !clean && (meaningful || !!saved);
  useEffect(() => {
    if (loading || !dirty) return;
    const timer = setTimeout(() => void save(), 2000);
    return () => clearTimeout(timer);
  }, [dirty, loading, save, serialized]);
  useEffect(() => {
    const interval = setInterval(() => void save(), 15_000);
    const flush = () => void save();
    const discarded = (event: Event) => {
      const discardedId = (event as CustomEvent<string>).detail;
      if (discardedId !== identity.current?.id) return;
      generation.current++;
      identity.current = null;
      acknowledged.current = "";
      uncertainSave.current = null;
      rejectedFirstSave.current = false;
      completedPayload.current = current.current.serialized;
      blocked.current = false;
      if (new URL(window.location.href).searchParams.get("draft") === discardedId) replaceDraftUrl();
      setSaved(undefined);
      setSaving(false);
      setMessage("");
      setConflict(false);
    };
    window.addEventListener(draftWarningEvent, flush);
    window.addEventListener(draftDiscardedEvent, discarded);
    return () => {
      clearInterval(interval);
      window.removeEventListener(draftWarningEvent, flush);
      window.removeEventListener(draftDiscardedEvent, discarded);
    };
  }, [save]);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(draftStatusEvent, { detail: dirty ? "dirty" : clean ? "saved" : null }));
    return () => { window.dispatchEvent(new CustomEvent(draftStatusEvent, { detail: null })); };
  }, [clean, dirty]);

  async function prepareSubmission(): Promise<DraftRef | null | false> {
    if (!identity.current && !id) return null;
    await save();
    if (!blocked.current && acknowledged.current !== serialized) await save();
    // A definite first-save rejection leaves the established, draft-free posting path available.
    if (rejectedFirstSave.current && serialized === current.current.serialized && !id) return null;
    return !blocked.current && serialized === current.current.serialized && acknowledged.current === serialized && identity.current?.version
      ? identity.current : false;
  }

  function complete() {
    generation.current++;
    completedPayload.current = current.current.serialized;
    identity.current = null;
    acknowledged.current = "";
    uncertainSave.current = null;
    rejectedFirstSave.current = false;
    blocked.current = false;
    setSaved(undefined);
    setMessage("");
    setConflict(false);
    if (id) replaceDraftUrl();
  }

  const discard = useCallback(async () => {
    generation.current++;
    const ref = identity.current;
    identity.current = null;
    acknowledged.current = "";
    uncertainSave.current = null;
    rejectedFirstSave.current = false;
    blocked.current = true;
    setSaved(undefined);
    setMessage("");
    setConflict(false);
    if (id) replaceDraftUrl();
    if (ref?.version) await discardDraft(ref);
  }, [id]);

  function saveSeparate() {
    complete();
    completedPayload.current = null;
    void save();
  }

  return { save, prepareSubmission, complete, saveSeparate, discard, conflict, clean, dirty, saving, loading, message, savedAt: saved?.at };
}
