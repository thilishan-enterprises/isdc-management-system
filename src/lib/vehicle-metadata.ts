export type VehicleMetadataInput = {
  currentOdometerKm: string;
  licenceExpiryDate: string;
  insuranceExpiryDate: string;
};

function parseDate(value: string) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
    ? parsed
    : undefined;
}

export function parseVehicleMetadata(input: VehicleMetadataInput) {
  let currentOdometerKm: number | null = null;
  if (input.currentOdometerKm) {
    if (!/^\d{1,10}$/.test(input.currentOdometerKm))
      return { success: false as const, error: "Enter the latest odometer as a whole number of kilometres." };
    currentOdometerKm = Number(input.currentOdometerKm);
    if (!Number.isSafeInteger(currentOdometerKm) || currentOdometerKm > 2_147_483_647)
      return { success: false as const, error: "The odometer value is outside the supported range." };
  }
  const licenceExpiryDate = parseDate(input.licenceExpiryDate);
  const insuranceExpiryDate = parseDate(input.insuranceExpiryDate);
  if (licenceExpiryDate === undefined || insuranceExpiryDate === undefined)
    return { success: false as const, error: "Enter valid licence and insurance expiry dates." };
  return { success: true as const, currentOdometerKm, licenceExpiryDate, insuranceExpiryDate };
}
