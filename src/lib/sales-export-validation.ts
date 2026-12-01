export function parseSelectedSaleIds(value: unknown, limit: number) {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some(
      (id) => typeof id !== "string" || !id.trim() || id.length > 100,
    )
  ) {
    return { success: false as const, error: "Invalid sale selection." };
  }
  const ids = [...new Set(value as string[])];
  if (ids.length > limit) {
    return {
      success: false as const,
      error: `You can export a maximum of ${limit} sales at once.`,
    };
  }
  return { success: true as const, ids };
}
