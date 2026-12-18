/** Prefer mutable customer master data for workflows that act on the current profile. */
export function preferCurrentCustomerProfile<T>(current: T, snapshot: T | null): T;
export function preferCurrentCustomerProfile<T>(current: T | null, snapshot: T | null): T | null;
export function preferCurrentCustomerProfile<T>(current: T | null, snapshot: T | null): T | null {
  return current ?? snapshot;
}
