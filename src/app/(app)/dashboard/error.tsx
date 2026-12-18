"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Dashboard failed to load.", error); }, [error]);
  return <section className="mx-auto flex min-h-64 w-full max-w-screen-2xl flex-col items-center justify-center gap-3 rounded-xl border border-border/70 bg-card p-6 text-center" role="alert">
    <h2 className="text-base font-semibold">Dashboard data is unavailable</h2>
    <p className="max-w-md text-sm text-muted-foreground">The dashboard could not load business metrics right now. Try again.</p>
    <Button type="button" variant="outline" onClick={() => reset()}>Retry</Button>
  </section>;
}
