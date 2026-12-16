"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function ReportsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("Reports page could not be loaded.", error.digest); }, [error.digest]);
  return <main className="mx-auto flex w-full max-w-xl flex-col gap-3 p-6" role="alert">
    <h1 className="text-lg font-semibold">Reports could not be loaded</h1>
    <p className="text-sm text-muted-foreground">The report request may contain an invalid filter, or the service may be temporarily unavailable. Your records were not changed.</p>
    <div className="flex gap-2"><button type="button" onClick={reset} className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground">Try again</button>
      <Link href="/reports" className="rounded-lg border border-input px-3 py-2 text-sm">Reset report filters</Link></div>
  </main>;
}
