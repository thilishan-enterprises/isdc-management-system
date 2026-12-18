import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { getActiveSession } from "@/lib/auth-guards";
import { getSriLankaCreatedAtRange } from "@/lib/customer-created-date";
import { csvDownload, findSalesForExport, MAX_SALES_EXPORT_RECORDS, salesExportCsv } from "@/lib/sales-export";
import { buildSalesCustomerSearch } from "../_lib/sales-search";
import { parseSalesDirectoryParams, salesStatusWhere } from "../_lib/sales-directory";

export async function GET(request: NextRequest) {
  if (!(await getActiveSession())) {
    return NextResponse.json({ error: "Authentication is required to export sales." }, { status: 401 });
  }
  try {
    const raw = Object.fromEntries(request.nextUrl.searchParams.entries());
    const params = parseSalesDirectoryParams(raw);
    const conditions: Prisma.SaleWhereInput[] = [];
    if (params.q) conditions.push(buildSalesCustomerSearch(params.q, params.searchMode));
    conditions.push(salesStatusWhere(params.status));
    if (params.salesman) conditions.push({ salesEmployeeId: params.salesman });
    const dates = getSriLankaCreatedAtRange(params.saleFrom, params.saleTo);
    if (dates) conditions.push({ saleDate: dates });
    if (params.area) conditions.push({ OR: [
      { customerSnapshot: { is: { area: { equals: params.area, mode: "insensitive" } } } },
      { AND: [{ customerSnapshot: { is: null } }, { customer: { is: { area: { equals: params.area, mode: "insensitive" } } } }] },
    ] });
    const sales = await findSalesForExport(conditions.length ? { AND: conditions } : {});
    if (sales.length > MAX_SALES_EXPORT_RECORDS) {
      return NextResponse.json({ error: `This export exceeds ${MAX_SALES_EXPORT_RECORDS} sales. Narrow the filters and try again.` }, { status: 400 });
    }
    return csvDownload(salesExportCsv(sales), `sales-${new Date().toISOString().slice(0, 10)}.csv`);
  } catch {
    console.error("Sales export failed.");
    return NextResponse.json({ error: "Unable to export sales." }, { status: 500 });
  }
}
