import type { LoginRole } from "./login-policy";

export const usernamePreferenceKey = "isdc.login.usernames.v1";
export type RememberedUsernames = Partial<Record<LoginRole, string>>;

function validUsername(value: unknown): value is string {
  return typeof value === "string" && value.length <= 1024 && value === value.trim() &&
    value.length > 0 && !/[\u0000-\u001f\u007f]/.test(value);
}

export function readRememberedUsernames(storage: Pick<Storage, "getItem">): RememberedUsernames {
  try {
    const raw = storage.getItem(usernamePreferenceKey);
    if (!raw || raw.length > 16_384) return {};
    const data = JSON.parse(raw);
    if (!data || data.version !== 1) return {};
    return {
      ...(validUsername(data.ADMIN) && { ADMIN: data.ADMIN }),
      ...(validUsername(data.STAFF) && { STAFF: data.STAFF }),
    };
  } catch {
    return {};
  }
}

export function updateRememberedUsername(storage: Storage, role: LoginRole, username?: string) {
  const values = readRememberedUsernames(storage);
  if (username !== undefined && validUsername(username)) values[role] = username;
  if (username === undefined) delete values[role];
  try {
    if (values.ADMIN || values.STAFF) storage.setItem(usernamePreferenceKey, JSON.stringify({ version: 1, ...values }));
    else storage.removeItem(usernamePreferenceKey);
  } catch { /* Sign-in and the current form remain available without storage. */ }
  return values;
}
