import ExcelJS from "exceljs";
import { getActiveSession } from "@/lib/auth-guards";

export async function GET() {
  if (!await getActiveSession()) return Response.json({ error: "Sign in to download the template." }, { status: 401 });
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Commissions");
  sheet.addRow(["Product Name", "Brand", "Sales Commission"]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach(column => { column.width = 28; });
  const data = await workbook.xlsx.writeBuffer();
  return new Response(new Uint8Array(data), { headers: {
    "Cache-Control": "private, no-store",
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": 'attachment; filename="product-commission-update.xlsx"',
  } });
}
