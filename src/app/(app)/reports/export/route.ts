import { getActiveSession } from "@/lib/auth-guards";
import { businessReportCsv } from "@/lib/business-report-csv";
import { businessReport, MAX_BUSINESS_REPORT_EXPORT_ROWS, ReportExportLimitError } from "@/lib/business-reports";
import { ReportFilterError, validateReportFilters } from "@/lib/business-report-policy";

export async function GET(request: Request) {
  const session = await getActiveSession();
  if (!session) return Response.json({ error: "Authentication is required to export reports." }, { status: 401 });
  if (session.user.role !== "ADMIN") return Response.json({ error: "Administrator access is required to export reports." }, { status: 403 });

  try {
    const params = new URL(request.url).searchParams;
    params.delete("page");
    params.delete("size");
    const filters = validateReportFilters(Object.fromEntries(params.entries()));
    const report = await businessReport(filters, { exportLimit: MAX_BUSINESS_REPORT_EXPORT_ROWS });
    const filename = `business-report-${filters.category}-${filters.from}-${filters.to}.csv`;
    return new Response(`\ufeff${businessReportCsv(report)}\r\n`, {
      headers: {
        "cache-control": "private, no-store",
        "content-disposition": `attachment; filename="${filename}"`,
        "content-type": "text/csv; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof ReportFilterError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof ReportExportLimitError) return Response.json({ error: error.message, rows: error.rowCount, limit: error.limit }, { status: 413 });
    console.error("Business report CSV export failed.");
    return Response.json({ error: "Unable to export this report right now." }, { status: 500 });
  }
}
