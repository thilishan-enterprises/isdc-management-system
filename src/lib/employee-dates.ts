import { collectionDay } from "./collection-money";

export const dateText = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "";
export const dateLabel = (date: Date | null) => dateText(date) || "Not recorded";

export function employeeDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(Number(date)) && dateText(date) === value ? date : null;
}

export function employeeMonth(value: string, today = collectionDay()) {
  const requested = employeeDay(value + "-01");
  const month = requested && value <= today.slice(0, 7) ? value : today.slice(0, 7);
  const start = employeeDay(month + "-01")!;
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const days = [];
  for (const day = new Date(start); day < end && dateText(day) <= today; day.setUTCDate(day.getUTCDate() + 1)) {
    days.push(dateText(day));
  }
  return { month, start, end, days };
}

export function withinEmployment(day: string, employee: {
  joiningDate: Date | null; resignationDate: Date | null;
  employmentPeriods?: { startsOn: Date; endsOn: Date | null }[];
}) {
  if (employee.employmentPeriods?.length) return employee.employmentPeriods.some(period =>
    day >= dateText(period.startsOn) && (!period.endsOn || day <= dateText(period.endsOn)));
  return (!employee.joiningDate || day >= dateText(employee.joiningDate))
    && (!employee.resignationDate || day <= dateText(employee.resignationDate));
}

export const attendanceLabels = { PRESENT: "Present", ABSENT: "Absent", DAY_OFF: "Day off", LEAVE: "Leave" } as const;

export function describeEmployeeAttendance(
  day: string,
  employee: Parameters<typeof withinEmployment>[1],
  hasActivity: boolean,
  override?: keyof typeof attendanceLabels,
  today = collectionDay(),
) {
  const employed = withinEmployment(day, employee);
  if (override) return {
    label: attendanceLabels[override], manual: true,
    conflict: hasActivity && (override !== "PRESENT" || !employed),
  };
  if (day > today) return { label: "Upcoming", manual: false, conflict: false };
  if (!employed) return { label: "Not employed", manual: false, conflict: hasActivity };
  if (hasActivity) return { label: "Present", manual: false, conflict: false };
  return {
    label: day === today ? "In progress" : employee.joiningDate ? "Absent" : "Not recorded",
    manual: false,
    conflict: false,
  };
}

export function operationalEmployeeOptions(rows: { id: string; fullName: string; resignationDate: Date | null }[], today: string) {
  return rows.map(row => ({ id: row.id, fullName: row.fullName,
    currentEligible: !row.resignationDate || dateText(row.resignationDate) >= today }));
}
