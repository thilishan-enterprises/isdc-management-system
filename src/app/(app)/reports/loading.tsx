export default function ReportsLoading() {
  return <main className="mx-auto w-full max-w-screen-2xl space-y-4 p-4" role="status" aria-live="polite">
    <span className="sr-only">Loading report data…</span>
    <div className="h-8 w-56 animate-pulse rounded-lg bg-muted" />
    <div className="h-12 animate-pulse rounded-lg bg-muted" />
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-28 animate-pulse rounded-xl bg-muted" />)}</div>
    <div className="h-64 animate-pulse rounded-xl bg-muted" />
  </main>;
}
