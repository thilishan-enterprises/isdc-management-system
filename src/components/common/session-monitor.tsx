"use client";

import { useEffect, useRef, useState } from "react";
import { signOut } from "next-auth/react";
import type { Session } from "next-auth";
import { idleMs, syncMs, warningMs } from "@/lib/session-policy";
import { ConfirmationDialog } from "./confirmation-dialog";
import { loginNotice, type loginNotices } from "@/lib/login-policy";
import { draftStatusEvent, draftWarningEvent } from "@/hooks/use-user-draft";

type Timing = NonNullable<Session["user"]["timing"]>;
const activityEvents = ["keydown", "pointerdown", "pointermove", "touchstart", "touchmove", "wheel"] as const;
const channelName = "isdc-session-v1";

export function SessionMonitor({ initial }: { initial: Timing }) {
  const [remaining, setRemaining] = useState(initial.at - initial.now);
  const [reason, setReason] = useState(initial.reason);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [draftStatus, setDraftStatus] = useState<"saved" | "dirty" | null>(null);
  const controls = useRef<{ continue: () => void; leave: () => void } | null>(null);
  const warning = remaining <= warningMs;

  useEffect(() => {
    const status = (event: Event) => setDraftStatus((event as CustomEvent<typeof draftStatus>).detail);
    window.addEventListener(draftStatusEvent, status);
    return () => window.removeEventListener(draftStatusEvent, status);
  }, []);
  useEffect(() => {
    if (warning) window.dispatchEvent(new Event(draftWarningEvent));
  }, [warning]);

  useEffect(() => {
    let clock = { timing: initial, received: performance.now() };
    let dirtyAt = -Infinity;
    let lastRequest = performance.now();
    let busy = false;
    let leaving = false;
    let mounted = true;
    let channel: BroadcastChannel | undefined;
    try { channel = new BroadcastChannel(channelName); } catch { /* Recheck via visibility and periodic reads. */ }

    const left = () => clock.timing.at - clock.timing.now - (performance.now() - clock.received);
    async function leave(clearCookie: boolean, notice: keyof typeof loginNotices) {
      if (leaving) return;
      leaving = true;
      window.dispatchEvent(new Event("isdc-session-ending"));
      if (clearCookie) {
        try {
          await Promise.race([signOut({ redirect: false }), new Promise<void>(resolve => setTimeout(resolve, 1_500))]);
        } catch { /* The server deadline still applies. */ }
        channel?.postMessage({ ended: notice });
      }
      window.location.replace(`/login?notice=${notice}`);
    }

    function expiryNotice() {
      if (left() > 0) return "ended";
      return clock.timing.reason === "idle" ? "inactivity" : clock.timing.reason === "midnight" ? "midnight" : "ended";
    }

    async function refresh(write = false, explicit = false) {
      if (busy || leaving) return;
      busy = true;
      lastRequest = performance.now();
      if (explicit) { setPending(true); setError(false); }
      try {
        const response = await fetch("/api/session-activity", {
          cache: "no-store", signal: AbortSignal.timeout(4_000),
          ...(write && {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ idleUntil: clock.timing.idleUntil, explicit }),
          }),
        });
        if (!mounted || leaving) return;
        if (response.status === 401) { void leave(true, expiryNotice()); return; }
        if (!response.ok) throw new Error("Could not check session");
        const timing: Timing = await response.json();
        if (!mounted || leaving) return;
        // Use the request start as a conservative anchor when there is network latency.
        clock = { timing, received: lastRequest };
        setReason(timing.reason);
        setRemaining(left());
        if (write) {
          if (dirtyAt <= lastRequest) dirtyAt = -Infinity;
          channel?.postMessage("activity");
        }
      } catch {
        if (!mounted || leaving) return;
        if (left() <= 0) void leave(true, expiryNotice());
        else if (explicit) setError(true);
      } finally {
        busy = false;
        if (explicit && mounted) setPending(false);
      }
    }

    function activity(event: Event) {
      if (!event.isTrusted || document.visibilityState !== "visible" || !document.hasFocus() ||
          left() <= warningMs || (event instanceof KeyboardEvent && event.repeat)) return;
      dirtyAt = performance.now();
      if (dirtyAt - lastRequest >= syncMs) void refresh(true);
    }
    function tick() {
      const time = left();
      setRemaining(time);
      if (time <= 0) { void refresh(); return; }
      const elapsed = performance.now() - lastRequest;
      const recent = performance.now() - dirtyAt <= syncMs && dirtyAt > lastRequest;
      if (recent && clock.timing.reason === "idle" &&
          (elapsed >= syncMs || (time <= warningMs && elapsed >= 1_000))) {
        void refresh(true);
      } else if (elapsed >= syncMs) void refresh();
    }
    const resume = () => { if (document.visibilityState === "visible") void refresh(); };
    const ended = () => void leave(false, "signedOut");
    const interval = setInterval(tick, 500);
    controls.current = { continue: () => void refresh(true, true), leave: () => void leave(true, "signedOut") };
    if (channel) channel.onmessage = event => {
      const notice = event.data?.ended;
      if (loginNotice(notice)) void leave(false, notice);
      else void refresh();
    };
    for (const event of activityEvents) window.addEventListener(event, activity, { passive: true, capture: true });
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("isdc-signed-out", ended);
    document.addEventListener("visibilitychange", resume);
    void refresh();
    return () => {
      mounted = false;
      controls.current = null;
      clearInterval(interval);
      channel?.close();
      for (const event of activityEvents) window.removeEventListener(event, activity, true);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("isdc-signed-out", ended);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [initial]);

  const seconds = Math.min(idleMs / 1_000, Math.max(0, Math.ceil(remaining / 1_000)));
  const midnight = reason === "midnight";
  const idle = reason === "idle";
  return (
    <ConfirmationDialog
      open={remaining <= warningMs}
      compact tone="neutral" dismissible={false} hideCancel={!idle}
      title={midnight ? "Daily session ending" : "Your session is about to expire"}
      description={midnight
        ? "For security, all sessions end at midnight. Please complete your current work and sign in again."
        : idle ? "You have been inactive. Continue your session to avoid being automatically signed out."
          : "Your session has reached its time limit. Sign in again to continue."}
      confirmLabel={idle ? "Continue Session" : "Sign Out Now"} cancelLabel="Sign Out Now"
      pending={pending} confirmDisabled={idle && remaining <= 0}
      onConfirm={() => idle ? controls.current?.continue() : controls.current?.leave()} onCancel={() => controls.current?.leave()}
    >
      <p role="timer" aria-label="Remaining session time" className="font-mono text-lg tabular-nums">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </p>
      {draftStatus && <p className="text-sm">{draftStatus === "saved"
        ? "Your draft has been saved. You can resume your work after signing in again."
        : "Some recent changes have not been saved and may be lost if your session ends."}</p>}
      {error && <p role="alert" className="text-sm text-destructive">The session could not be continued. Try again before it expires.</p>}
    </ConfirmationDialog>
  );
}

export function announceSignOut() {
  try {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage({ ended: "signedOut" });
    channel.close();
  } catch { /* Other tabs recheck periodically. */ }
  window.dispatchEvent(new Event("isdc-signed-out"));
}
