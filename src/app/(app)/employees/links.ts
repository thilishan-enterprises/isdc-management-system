export function employeeReturn(value: unknown) {
  return typeof value === "string" && value.length <= 400 && /^\/employees(?:\?[^#]*)?$/.test(value) ? value : "/employees";
}
export const pageNumber = (value?: string) => Math.min(250, Math.max(1, Number.parseInt(value ?? "", 10) || 1));
