import { collectionDate, collectionDay } from "@/lib/collection-money";

export const reportCategories = ["overview", "sales", "collections", "receivables", "employee-commission", "inventory", "vehicle-expense"] as const;
export type ReportCategory = typeof reportCategories[number];
export type ReportGroup = "employee" | "product" | "area" | "status" | "collector" | "method" | "customer" | "aging" | "earning" | "payment" | "event" | "stock" | "movement" | "expense" | "activity" | "snapshot" | "sale-association";
export type ReportFilters = { category: ReportCategory; from: string; to: string; page: number; size: number; query: string; status: string; type: string; groupBy: ReportGroup; dateBasis: string; employeeId: string; vehicleId: string; productId: string };
export class ReportFilterError extends Error { constructor(message: string) { super(message); this.name = "ReportFilterError"; } }

const dayRegex = /^\d{4}-\d{2}-\d{2}$/;
function validDay(value: string) { return dayRegex.test(value) && Boolean(collectionDate(value)); }

export function validateReportFilters(input: Record<string, unknown>, today = collectionDay()): ReportFilters {
  if (input.category !== undefined && !reportCategories.includes(input.category as ReportCategory)) throw new ReportFilterError("Choose a supported report category.");
  const category = (input.category as ReportCategory | undefined) ?? "overview";
  const monthStart = `${today.slice(0, 7)}-01`;
  const from = input.from === undefined ? monthStart : input.from;
  const to = input.to === undefined ? today : input.to;
  if (typeof from !== "string" || !validDay(from) || typeof to !== "string" || !validDay(to)) throw new ReportFilterError("Enter valid report dates.");
  const rangeDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  if (rangeDays < 0) throw new ReportFilterError("The end date must be on or after the start date.");
  if (rangeDays > 365) throw new ReportFilterError("Choose a date range of 366 days or less.");
  const requestedPage = typeof input.page === "string" && /^\d+$/.test(input.page) ? Number(input.page) : 1;
  const requestedSize = typeof input.size === "string" && /^\d+$/.test(input.size) ? Number(input.size) : 25;
  const query = typeof input.query === "string" ? input.query.trim().slice(0, 80) : "";
  const status = typeof input.status === "string" ? input.status : "";
  const statusValues = category === "sales" ? ["", "ACTIVE", "PAID", "CANCELLED", "WRITTEN_OFF"] : category === "vehicle-expense" ? ["", "POSTED", "VOIDED", "RECORDED"] : [""];
  if (!statusValues.includes(status)) throw new ReportFilterError("Choose a supported report status.");
  if (status && !["sales", "vehicle-expense"].includes(category)) throw new ReportFilterError("This status filter is unavailable for the selected report.");
  const type = typeof input.type === "string" ? input.type : "";
  if (input.query !== undefined && category === "overview") throw new ReportFilterError("Search is unavailable for the overview report.");
  const defaultGroup: ReportGroup = category === "sales" ? "employee" : category === "collections" ? "collector" : category === "receivables" ? "aging" : category === "employee-commission" ? "earning" : category === "inventory" ? "stock" : category === "vehicle-expense" ? "expense" : "status";
  const allowedGroups: ReportGroup[] = category === "sales" ? ["employee", "product", "area", "status"] :
    category === "collections" ? ["collector", "method", "area", "status"] : category === "receivables" ? ["aging", "customer", "area"] : category === "employee-commission" ? ["earning", "payment", "event", "activity"] : category === "inventory" ? ["stock", "movement"] : category === "vehicle-expense" ? ["expense", "activity", "snapshot", "sale-association"] : ["status"];
  if (input.groupBy !== undefined && (typeof input.groupBy !== "string" || !allowedGroups.includes(input.groupBy as ReportGroup))) throw new ReportFilterError("Choose a supported report grouping.");
  const groupBy = input.groupBy === undefined ? defaultGroup : input.groupBy as ReportGroup;
  const typeValues = category === "inventory" && groupBy === "movement" ? ["", "OPENING_STOCK", "STOCK_IN", "SALE_ISSUE", "RETURN_RESTOCK", "DELETION_RESTOCK", "MANUAL_ADJUSTMENT", "REVERSAL", "SALE_CORRECTION"] : category === "vehicle-expense" && groupBy === "expense" ? ["", "FUEL", "OTHER", "GENERAL", "MAINTENANCE"] : [""];
  if (!typeValues.includes(type)) throw new ReportFilterError("Choose a supported report type.");
  if (status && category === "vehicle-expense" && groupBy !== "expense") throw new ReportFilterError("Payment status applies only to Vehicle & Expense registers.");
  const dateBasisValues = category === "employee-commission" ? ["earning", "payment", "posted"] : category === "inventory" || category === "vehicle-expense" ? ["business", "recorded"] : [""];
  const dateBasis = typeof input.dateBasis === "string" ? input.dateBasis : category === "employee-commission" ? "earning" : category === "inventory" || category === "vehicle-expense" ? "business" : "";
  if (!dateBasisValues.includes(dateBasis)) throw new ReportFilterError("Choose a supported report date basis.");
  if (input.dateBasis !== undefined && !["employee-commission", "inventory", "vehicle-expense"].includes(category)) throw new ReportFilterError("Date basis applies only to activity reports with multiple date fields.");
  if (category === "employee-commission" && groupBy === "activity" && dateBasis === "payment") throw new ReportFilterError("Employee activity uses earning-day or posted-at dates.");
  const employeeId = typeof input.employeeId === "string" ? input.employeeId.trim() : "";
  if (employeeId.length > 80 || /[\u0000-\u001f\u007f]/.test(employeeId)) throw new ReportFilterError("Choose a valid employee filter.");
  if (employeeId && category !== "employee-commission") throw new ReportFilterError("Employee filter applies only to Employee & Commission reports.");
  const vehicleId = typeof input.vehicleId === "string" ? input.vehicleId.trim() : "";
  const productId = typeof input.productId === "string" ? input.productId.trim() : "";
  if (vehicleId.length > 80 || /[\u0000-\u001f\u007f]/.test(vehicleId) || (vehicleId && category !== "vehicle-expense")) throw new ReportFilterError("Choose a valid vehicle filter.");
  if (productId.length > 80 || /[\u0000-\u001f\u007f]/.test(productId) || (productId && category !== "inventory")) throw new ReportFilterError("Choose a valid product filter.");
  return { category, from, to, page: Math.min(Math.max(1, requestedPage), 100_000), size: [10, 25, 50, 100].includes(requestedSize) ? requestedSize : 25, query, status, type, groupBy, dateBasis, employeeId, vehicleId, productId };
}

export function reportAgingBand(daysOverdue: number) {
  if (!Number.isInteger(daysOverdue)) throw new RangeError("Overdue days must be a whole number.");
  if (daysOverdue <= 0) return "Not yet overdue";
  if (daysOverdue <= 30) return "1–30 days";
  if (daysOverdue <= 60) return "31–60 days";
  if (daysOverdue <= 90) return "61–90 days";
  return "Over 90 days";
}
