import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export type MonthlyPerformance = { label: string; sales: number; collections: number; writeOffs: number };

function chartAmount(value: number) {
  const rounded = String(Math.round(value));
  return `LKR ${rounded.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

export function MonthlyPerformanceChart({ data }: { data: MonthlyPerformance[] }) {
  const max = Math.max(0, ...data.flatMap((row) => [row.sales, row.collections]));
  const height = 210;
  const chartTop = 12;
  const chartBottom = 174;
  const chartHeight = chartBottom - chartTop;
  const step = data.length ? 760 / data.length : 0;
  const barWidth = Math.min(15, step * 0.28);
  const hasActivity = data.some((row) => row.sales > 0 || row.collections > 0);

  return <Card className="gap-0 border-border/70 py-0 shadow-sm">
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 border-b border-border/70 px-4 py-3.5 sm:px-5">
      <div><CardTitle className="text-sm">Monthly sales and collections</CardTitle><CardDescription>Sales and payments received; * marks this month so far.</CardDescription></div>
      <div className="flex gap-4 text-xs text-muted-foreground"><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-primary" />Sales</span><span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-emerald-600 dark:bg-emerald-400" />Collections</span></div>
    </CardHeader>
    <CardContent className="p-3 sm:p-5">
      {!hasActivity ? <div className="flex h-52 items-center justify-center text-sm text-muted-foreground">No sales or collections in this period.</div> :
        <div className="w-full overflow-x-auto" role="img" aria-label="Grouped monthly sales and posted collections for the current and previous eleven months">
          <svg viewBox={`0 0 800 ${height}`} className="h-52 min-w-[640px] w-full" aria-hidden="true">
            {[0, 1, 2, 3].map((line) => {
              const y = chartTop + chartHeight * line / 3;
              return <g key={line}><line x1="32" x2="790" y1={y} y2={y} className="stroke-border" strokeDasharray={line === 3 ? undefined : "3 5"} />
                <text x="27" y={y + 3} textAnchor="end" className="fill-muted-foreground" fontSize="9">{chartAmount(max * (1 - line / 3))}</text></g>;
            })}
            {data.map((row, index) => {
              const center = 42 + index * step + step / 2;
              const salesHeight = max ? row.sales / max * chartHeight : 0;
              const collectionHeight = max ? row.collections / max * chartHeight : 0;
              return <g key={row.label}>
                <g aria-label={`${row.label} sales: ${chartAmount(row.sales)}`}><rect x={center - barWidth - 1} y={chartBottom - salesHeight} width={barWidth} height={salesHeight} rx="2" className="fill-primary" /></g>
                <g aria-label={`${row.label} collections: ${chartAmount(row.collections)}`}><rect x={center + 1} y={chartBottom - collectionHeight} width={barWidth} height={collectionHeight} rx="2" className="fill-emerald-600 dark:fill-emerald-400" /></g>
                <text x={center} y="194" textAnchor="middle" className="fill-muted-foreground" fontSize="9">{row.label}</text>
              </g>;
            })}
          </svg>
        </div>}
    </CardContent>
  </Card>;
}

export function MonthlyWriteOffChart({ data }: { data: MonthlyPerformance[] }) {
  const max = Math.max(0, ...data.map((row) => row.writeOffs));
  const hasActivity = data.some((row) => row.writeOffs > 0);
  const height = 210, top = 14, bottom = 174, chartHeight = bottom - top;
  const step = data.length ? 760 / data.length : 0;
  const barWidth = Math.min(22, step * 0.48);
  return <Card className="flex min-w-0 flex-col gap-0 border-border/70 py-0 shadow-sm">
    <CardHeader className="border-b border-border/70 px-4 py-3.5 sm:px-5"><CardTitle className="text-sm">Recorded write-offs</CardTitle><CardDescription>Amounts written off; * marks this month so far.</CardDescription></CardHeader>
    <CardContent className="flex flex-1 flex-col justify-center p-3 sm:p-5">
      {!hasActivity ? <div className="flex h-52 items-center justify-center text-center text-sm text-muted-foreground">No recorded write-offs in this period.</div> :
        <div className="w-full overflow-x-auto" role="img" aria-label="Monthly explicitly recorded sale write-off amounts for the current and previous eleven months">
          <svg viewBox={`0 0 800 ${height}`} className="h-52 min-w-[560px] w-full" aria-hidden="true">
            {[0, 1, 2, 3].map((line) => { const y = top + chartHeight * line / 3; return <g key={line}><line x1="32" x2="790" y1={y} y2={y} className="stroke-border" strokeDasharray={line === 3 ? undefined : "3 5"} /><text x="27" y={y + 3} textAnchor="end" className="fill-muted-foreground" fontSize="9">{chartAmount(max * (1 - line / 3))}</text></g>; })}
            {data.map((row, index) => { const center = 42 + index * step + step / 2; const barHeight = max ? row.writeOffs / max * chartHeight : 0; return <g key={row.label}><g aria-label={`${row.label} recorded write-offs: ${chartAmount(row.writeOffs)}`}><rect x={center - barWidth / 2} y={bottom - barHeight} width={barWidth} height={barHeight} rx="3" className="fill-rose-600 dark:fill-rose-400" /></g><text x={center} y="194" textAnchor="middle" className="fill-muted-foreground" fontSize="9">{row.label}</text></g>; })}
          </svg>
        </div>}
    </CardContent>
  </Card>;
}
