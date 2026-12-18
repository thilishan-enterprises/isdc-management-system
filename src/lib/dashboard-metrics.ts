import { collectionDate, collectionDay } from "./collection-money";

export const DASHBOARD_SALE_STATUSES = ["ACTIVE", "PAID", "WRITTEN_OFF"] as const;

export function dashboardMonthRange(now: Date) {
  const day = collectionDay(now);
  const [year, month] = day.slice(0, 7).split("-").map(Number);
  const firstMonth = `${day.slice(0, 7)}-01`;
  const from = collectionDate(firstMonth)!;
  const nextMonth = new Date(Date.UTC(year, month, 1));
  const to = collectionDate(`${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, "0")}-01`)!;
  const firstVisibleMonth = new Date(Date.UTC(year, month - 1 - 11, 1));
  const months: Array<{ key: string; label: string }> = [];
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  for (let index = 0; index < 12; index += 1) {
    const date = new Date(Date.UTC(firstVisibleMonth.getUTCFullYear(), firstVisibleMonth.getUTCMonth() + index, 1));
    const month = date.getUTCMonth();
    months.push({ key: `${date.getUTCFullYear()}-${String(month + 1).padStart(2, "0")}`, label: `${monthNames[month]} ${String(date.getUTCFullYear()).slice(-2)}` });
  }
  return { from, to, firstMonth, currentMonth: day.slice(0, 7), months };
}
