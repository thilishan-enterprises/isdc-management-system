import { NextRequest, NextResponse } from "next/server";
import { getActiveSession } from "@/lib/auth-guards";
import {
  csvDownload,
  findSalesForExport,
  MAX_SALES_EXPORT_RECORDS,
  salesExportCsv,
} from "@/lib/sales-export";
import { parseSelectedSaleIds } from "@/lib/sales-export-validation";

export async function POST(request: NextRequest) {
  if (!(await getActiveSession())) {
    return NextResponse.json(
      { error: "Authentication is required to export selected sales." },
      { status: 401 },
    );
  }
  try {
    const body: unknown = await request.json().catch(() => null);
    const ids = body && typeof body === "object" && "ids" in body ? (body as { ids: unknown }).ids : null;
    const parsed = parseSelectedSaleIds(ids, MAX_SALES_EXPORT_RECORDS);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const sales = await findSalesForExport({ id: { in: parsed.ids } });
    if (sales.length !== parsed.ids.length) {
      return NextResponse.json({ error: "Some selected sales no longer exist. Refresh and try again." }, { status: 409 });
    }
    const byId = new Map(sales.map((sale) => [sale.id, sale]));
    const ordered = parsed.ids.map((id) => byId.get(id)).filter((sale): sale is (typeof sales)[number] => Boolean(sale));
    return csvDownload(salesExportCsv(ordered), "sales-selected.csv");
  } catch {
    console.error("Selected sales export failed.");
    return NextResponse.json({ error: "Unable to export selected sales." }, { status: 500 });
  }
}
