import ExcelJS from "exceljs";
import { getActiveSession } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { dateLabel, dateText, describeEmployeeAttendance, employeeDay, employeeMonth } from "@/lib/employee-dates";
import { collectionDay } from "@/lib/collection-money";
import { employeeActivity, employeeCollections, employeeSales, employeeWhere, validEmployeeId } from "@/lib/employee-views";
import { Prisma, type Employee } from "@/generated/prisma/client";
import { commissionBalances } from "@/lib/employee-commission-balances";

const limit = 5000;
type Cell = string | number;
const csvCell = (value: Cell) => {
  const text = String(value);
  const safe = /^(?:[\t\r\n]|[\s\u0000-\u001f]*[=+\-@])/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
};
const authorized = async () => (await getActiveSession())?.user.role === "ADMIN";
const denied = () => Response.json({ error: "Administrator access required." }, { status: 403 });
const invalid = () => Response.json({ error: "Choose a valid export scope and format." }, { status: 400 });
const profileHeaders = ["Employee ID", "Full name", "NIC", "Primary mobile", "Additional mobile", "Address", "Joining date", "Resignation date", "Status"];
const profile = (row: Employee): Cell[] => [row.id, row.fullName, row.nic ?? "Not recorded", row.mobile ?? "Not recorded",
  row.additionalMobile ?? "Not recorded", row.address ?? "Not recorded", dateLabel(row.joiningDate), dateLabel(row.resignationDate),
  row.isActive ? "Active" : "Inactive"];

async function download(scope: string, format: string, headings: string[], rows: Cell[][]) {
  if (rows.length > limit) return Response.json({ error: "Narrow the export to at most 5,000 rows." }, { status: 400 });
  const safeRows = rows.map(row => row.map(value => typeof value === "string" && /^(?:[\t\r\n]|[\s\u0000-\u001f]*[=+\-@])/.test(value)
    ? "'" + value : value));
  const headers = { "cache-control": "private, no-store", "content-disposition": 'attachment; filename="employees-' + scope + "." + format + '"' };
  if (format === "csv") return new Response("\ufeff" + [headings, ...safeRows].map(row => row.map(csvCell).join(",")).join("\r\n"), {
    headers: { ...headers, "content-type": "text/csv; charset=utf-8" },
  });
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Employees");
  sheet.addRow(headings).font = { bold: true };
  sheet.addRows(safeRows);
  sheet.columns.forEach(column => { column.width = 24; });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  return new Response(new Uint8Array(await workbook.xlsx.writeBuffer()), {
    headers: { ...headers, "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  });
}

export async function POST(request: Request) {
  if (!await authorized()) return denied();
  const body = await request.json().catch(() => null);
  if (!body || !["csv", "xlsx"].includes(body.format) || !Array.isArray(body.ids) || !body.ids.length || body.ids.length > limit
    || !body.ids.every(validEmployeeId) || new Set(body.ids).size !== body.ids.length) return invalid();
  const rows = await prisma.employee.findMany({ where: { id: { in: body.ids } } });
  if (rows.length !== body.ids.length) return Response.json({ error: "At least one selected record no longer exists." }, { status: 404 });
  const byId = new Map(rows.map(row => [row.id, row]));
  return download("selected", body.format, profileHeaders, body.ids.map((id: string) => profile(byId.get(id)!)));
}

export async function GET(request: Request) {
  if (!await authorized()) return denied();
  const params = new URL(request.url).searchParams;
  const scope = params.get("scope");
  const format = params.get("format");
  if (format !== "csv" && format !== "xlsx") return invalid();
  if (scope === "directory") {
    const rows = await prisma.employee.findMany({ where: employeeWhere(params.get("q") ?? ""),
      orderBy: [{ fullName: "asc" }, { id: "asc" }], take: limit + 1 });
    return download(scope, format, profileHeaders, rows.map(profile));
  }
  if (scope === "tasks") {
    const rows = await prisma.employeeTaskType.findMany({ where: { name: { contains: (params.get("q") ?? "").slice(0, 100), mode: "insensitive" } },
      orderBy: { name: "asc" }, take: limit + 1 });
    return download(scope, format, ["Task type", "Description", "Status"], rows.map(row => [row.name, row.description ?? "", row.isActive ? "Active" : "Inactive"]));
  }
  if (scope === "assignments") {
    const day = employeeDay(params.get("day") ?? "");
    if (!day) return invalid();
    const rows = await prisma.employeeAssignment.findMany({ where: { day }, include: { employee: true, taskType: true }, orderBy: { id: "asc" }, take: limit + 1 });
    return download(scope, format, ["Date", "Employee", "Task", "Assigned rate (%)", "Status", "Notes"], rows.map(row =>
      [dateText(row.day), row.employee.fullName, row.taskType.name, row.rate.toFixed(2), row.cancelledAt ? "Cancelled" : "Assigned", row.notes ?? ""]));
  }
  const id = params.get("id");
  if (!validEmployeeId(id)) return invalid();
  const month = employeeMonth(params.get("month") ?? "");
  if (scope === "sales") {
    const rows = await employeeSales(id, month, 0, limit + 1);
    return download(scope, format, ["Bill", "Customer", "Sale date", "Registered amount", "Advance", "Status"], rows.map(row =>
      [row.billNumber, (row.customerSnapshot ?? row.customer).fullName, dateText(row.saleDate), row.totalAmount.toFixed(2), row.advancePayment.toFixed(2), row.status]));
  }
  if (scope === "collections") {
    const rows = await employeeCollections(id, month, 0, limit + 1);
    return download(scope, format, ["Bill", "Customer", "Collection date", "Payment method", "Amount", "Status", "Group", "Recorded by"], rows.map(row =>
      [row.sale?.billNumber ?? "Archived sale", row.sale ? (row.sale.customerSnapshot ?? row.sale.customer).fullName : "Historical customer details retained", collectionDay(row.paymentDate), row.method ?? "Not recorded",
        row.amount.toFixed(2), row.status, row.collectionBatchId, row.collectionBatch.enteredBy.username]));
  }
  if (scope === "commission-payments") {
    const employee = await prisma.employee.findUnique({ where: { id }, select: { fullName: true } });
    if (!employee) return Response.json({ error: "Employee not found." }, { status: 404 });
    const rows = await prisma.employeeCommissionPayment.findMany({
      where: { employeeId: id, allocations: { some: { businessDate: { gte: month.start, lt: month.end } } } },
      orderBy: [{ postedAt: "desc" }, { id: "desc" }], take: limit + 1,
      select: { id: true, kind: true, actualDay: true, amount: true, postedAt: true, reason: true,
        actor: { select: { username: true } }, allocations: { orderBy: { businessDate: "asc" } } },
    });
    return download(scope, format, ["Employee", "Reference", "Kind", "Actual payment date", "Posted", "Amount (LKR)", "Allocation dates and amounts", "Actor", "Reason"],
      rows.map(row => [employee.fullName, row.id, row.kind, dateText(row.actualDay), row.postedAt.toISOString(), row.amount.toFixed(2),
        row.allocations.map(allocation => dateText(allocation.businessDate) + " " + allocation.amount.toFixed(2)).join("; "),
        row.actor?.username ?? "", row.reason ?? ""]));
  }
  if (scope === "commission-ledger") {
    const employee = await prisma.employee.findUnique({ where: { id }, select: { id: true, fullName: true } });
    if (!employee) return Response.json({ error: "Employee not found." }, { status: 404 });
    const [sources, collections, drivers, adjustments, allocations] = await Promise.all([
      prisma.employeeCommissionSource.findMany({ where: { employeeId: id, businessDate: { gte: month.start, lt: month.end } },
        orderBy: [{ businessDate: "asc" }, { postedAt: "asc" }, { id: "asc" }], select: {
          id: true, businessDate: true, postedAt: true, productName: true, brandName: true, quantity: true,
          unitCommission: true, amount: true, saleItem: { select: { sale: { select: { billNumber: true } }, saleIdentity: { select: { originalBillNumber: true } } } },
        } }),
      prisma.employeeCollectionCommission.findMany({ where: { employeeId: id, businessDate: { gte: month.start, lt: month.end } },
        orderBy: [{ businessDate: "asc" }, { postedAt: "asc" }, { batchId: "asc" }], include: { batch: { select: { payments: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, amount: true, collectionExpense: true,
            commissionAmount: true, expenseDescription: true },
        } } } } }),
      prisma.employeeDriverDay.findMany({ where: { employeeId: id, day: { gte: month.start, lt: month.end }, assigned: true },
        orderBy: [{ day: "asc" }, { postedAt: "asc" }] }),
      prisma.employeeCommissionAdjustment.findMany({ where: { employeeId: id, businessDate: { gte: month.start, lt: month.end } },
        orderBy: [{ businessDate: "asc" }, { postedAt: "asc" }, { id: "asc" }], include: { actor: { select: { username: true } } } }),
      prisma.employeeCommissionPaymentAllocation.findMany({ where: { businessDate: { gte: month.start, lt: month.end }, payment: { employeeId: id } },
        orderBy: [{ businessDate: "asc" }, { payment: { postedAt: "asc" } }, { paymentId: "asc" }], include: {
          payment: { select: { id: true, kind: true, actualDay: true, postedAt: true, amount: true, reason: true,
            actor: { select: { username: true } } } },
        } }),
    ]);
    const sourceOriginal = new Map<string, Prisma.Decimal | null>();
    for (const source of sources) sourceOriginal.set("SALES:" + source.id, source.amount);
    for (const source of collections) sourceOriginal.set("COLLECTIONS:" + source.batchId, source.amount);
    for (const source of drivers) sourceOriginal.set("DRIVER:" + id + ":" + dateText(source.day), source.amount);
    const rows: Cell[][] = [];
    const headings = ["Employee", "Activity date", "Posted at", "Event type", "Source type", "Source reference", "Original commission (LKR)",
      "Rate (%)", "Fixed unit amount (LKR)", "Quantity", "Gross collections (LKR)", "Collection expenses (LKR)",
      "Net commission basis (LKR)", "Correction difference (LKR)", "Correction reason", "Corrected commission (LKR)",
      "Unknown commission", "Correction actor", "Payment kind", "Actual payment date", "Payment total amount (LKR)",
      "Payment allocation (LKR)", "Payment reference",
      "Credit from date", "Credit to date", "Credit amount (LKR)", "Daily outstanding balance (LKR)",
      "Entry expenses (LKR)", "Shared batch expense (LKR)", "Shared expense description",
      "Collection entry details (reference; gross; expense; commission)"];
    const base = (activity: Date, posted: Date, event: string, type: string, reference: string): Cell[] =>
      [employee.fullName, dateText(activity), posted.toISOString(), event, type, reference, "", "", "", "", "", "", "", "", "", "", "No", "", "", "", "", "", "", "", "", "", "", "", "", "", ""];
    const balances = await commissionBalances(id);
    const dayBalance = (day: Date) => balances.find(balance => +balance.businessDate === +day)?.unpaid.toFixed(2) ?? "0.00";
    for (const source of sources) {
      const sale = base(source.businessDate, source.postedAt, "EARNING", "SALES", source.saleItem.sale?.billNumber ?? source.saleItem.saleIdentity.originalBillNumber ?? "Archived sale");
      sale[6] = source.amount?.toFixed(2) ?? ""; sale[8] = source.unitCommission?.toFixed(2) ?? ""; sale[9] = source.quantity;
      sale[16] = source.amount === null ? "Yes" : "No"; sale[26] = dayBalance(source.businessDate); rows.push(sale);
    }
    for (const source of collections) {
      const row = base(source.businessDate, source.postedAt, "EARNING", "COLLECTIONS", source.batchId);
      row[6] = source.amount.toFixed(2); row[7] = source.rate.toFixed(2); row[10] = source.gross.toFixed(2);
      row[11] = source.entryExpenses.plus(source.sharedExpense).toFixed(2); row[12] = source.net.toFixed(2);
      row[26] = dayBalance(source.businessDate); row[27] = source.entryExpenses.toFixed(2);
      row[28] = source.sharedExpense.toFixed(2); row[29] = source.sharedDescription ?? "";
      row[30] = source.batch.payments.map(payment => [payment.id, payment.amount.toFixed(2), payment.collectionExpense?.toFixed(2) ?? "0.00",
        payment.commissionAmount.toFixed(2), payment.expenseDescription ?? ""].join("; ")).join(" | ");
      rows.push(row);
    }
    for (const source of drivers) {
      const row = base(source.day, source.postedAt, "EARNING", "DRIVER", id + ":" + dateText(source.day));
      row[6] = source.amount?.toFixed(2) ?? ""; row[26] = dayBalance(source.day); rows.push(row);
    }
    for (const correction of adjustments) {
      const original = sourceOriginal.get(correction.sourceType + ":" + correction.sourceId) ?? correction.priorAmount;
      const row = base(correction.businessDate, correction.postedAt, "CORRECTION", correction.sourceType, correction.sourceId);
      row[6] = original?.toFixed(2) ?? ""; row[13] = correction.difference.toFixed(2); row[14] = correction.reason;
      row[15] = correction.amount.toFixed(2); row[16] = correction.amount === null ? "Yes" : "No";
      row[17] = correction.actor.username; row[26] = dayBalance(correction.businessDate); rows.push(row);
    }
    for (const allocation of allocations) {
      const payment = allocation.payment;
      const row = base(allocation.businessDate, payment.postedAt,
        payment.kind === "MANUAL" ? "CONFIRMED_PAYMENT" : payment.kind === "AUTOMATIC" ? "ASSUMED_SETTLEMENT"
          : payment.kind === "REVERSE_ASSUMPTION" ? "ASSUMPTION_REVERSAL" : "CREDIT_TRANSFER",
        "PAYMENT", payment.id);
      row[18] = payment.kind; row[19] = payment.actualDay ? dateText(payment.actualDay) : "";
      row[20] = payment.amount.toFixed(2); row[21] = allocation.amount.toFixed(2); row[22] = payment.reason ?? payment.id;
      if (payment.kind === "CREDIT") {
        row[23] = allocation.amount.lt(0) ? dateText(allocation.businessDate) : "";
        row[24] = allocation.amount.gt(0) ? dateText(allocation.businessDate) : "";
        row[25] = allocation.amount.abs().toFixed(2);
      }
      row[26] = dayBalance(allocation.businessDate); rows.push(row);
    }
    rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])) || String(a[2]).localeCompare(String(b[2])) || String(a[3]).localeCompare(String(b[3])));
    return download("commission-ledger", format, headings, rows);
  }
  if (scope !== "activity" && scope !== "commissions") return invalid();
  const employee = await prisma.employee.findUnique({ where: { id }, include: { employmentPeriods: true } });
  if (!employee) return Response.json({ error: "Employee not found." }, { status: 404 });
  const days = await employeeActivity(id, month);
  const [balances, paymentEvents] = await Promise.all([commissionBalances(id), prisma.employeeCommissionPaymentAllocation.findMany({
    where: { businessDate: { gte: month.start, lt: month.end }, payment: { employeeId: id } },
    select: { businessDate: true, amount: true, payment: { select: { kind: true } } },
  })]);
  return download(scope, format, ["Employee", "Date", "Duties", "Attendance", "Attendance source",
    "Effective commission (LKR)", "Unresolved sources", "Confirmed payments (LKR)", "Automatic assumptions (LKR)",
    "Assumption reversals (LKR)", "Credit transfers (signed LKR)", "Outstanding (LKR)", "Credit balance (LKR)"],
  days.map(day => {
    const active = day.assignments.filter(item => !item.cancelledAt);
    const duties = new Set(active.map(item => item.taskType.name));
    if (day.sales.length && !active.some(item => item.taskType.kind === "SALES")) duties.add("Sales");
    if (day.collections.length && !active.some(item => item.taskType.kind === "COLLECTIONS")) duties.add("Collections");
    const attendance = describeEmployeeAttendance(day.day, employee, duties.size > 0,
      day.attendance?.resetAt ? undefined : day.attendance?.status);
    const balance = balances.find(row => dateText(row.businessDate) === day.day);
    const events = paymentEvents.filter(item => dateText(item.businessDate) === day.day);
    const total = (kind: string) => events.filter(item => item.payment.kind === kind)
      .reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0)).toFixed(2);
    const credit = total("CREDIT");
    return [employee.fullName, day.day, [...duties].join(", "), attendance.label, attendance.manual ? "Manual" : "Automatic",
      balance?.earned.toFixed(2) ?? "", balance?.unresolved ?? 0, total("MANUAL"), total("AUTOMATIC"), total("REVERSE_ASSUMPTION"), credit,
      balance?.unpaid.gt(0) ? balance.unpaid.toFixed(2) : "0.00", balance?.unpaid.lt(0) ? balance.unpaid.abs().toFixed(2) : "0.00"];
  }));
}
