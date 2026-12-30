export function vehicleMaintenanceStatus(nextDate: string | null, today: string, soonDays = 7) {
  if (!nextDate) return "NOT_SCHEDULED" as const;
  const diff = Math.floor((Date.parse(`${nextDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (diff < 0) return "OVERDUE" as const;
  if (diff === 0) return "DUE_TODAY" as const;
  if (diff <= soonDays) return "DUE_SOON" as const;
  return "UP_TO_DATE" as const;
}
