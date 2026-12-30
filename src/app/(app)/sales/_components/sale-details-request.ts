import { getRecentSaleDetails, type RecentSaleDetails } from "../actions";

type SaleDetailsResult =
  | { success: true; sale: RecentSaleDetails }
  | { success: false; error: string };

const inFlightRequests = new Map<string, Promise<SaleDetailsResult>>();

export function requestSaleDetails(saleId: string, expectedCustomerId?: string) {
  const key = `${saleId}\u0000${expectedCustomerId ?? ""}`;
  const existing = inFlightRequests.get(key);
  if (existing) return existing;

  const request = getRecentSaleDetails(saleId, expectedCustomerId);
  inFlightRequests.set(key, request);
  void request.finally(() => {
    if (inFlightRequests.get(key) === request) inFlightRequests.delete(key);
  }).catch(() => undefined);
  return request;
}
