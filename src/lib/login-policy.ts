export type LoginRole = "ADMIN" | "STAFF";
export const isLoginRole = (value: unknown): value is LoginRole => value === "ADMIN" || value === "STAFF";

export const loginNotices = {
  inactivity: "Your session ended due to inactivity. Please sign in again.",
  midnight: "Your daily session has ended. Please sign in again.",
  ended: "Your session has ended. Please sign in again.",
  signedOut: "You signed out. Sign in again to continue.",
  passwordChanged: "Your password has been changed. Please sign in with your new password.",
};

export function loginNotice(value: unknown) {
  return typeof value === "string" && Object.hasOwn(loginNotices, value)
    ? loginNotices[value as keyof typeof loginNotices] : undefined;
}

export function safeAuthDestination(url: string, baseUrl: string) {
  const base = new URL(baseUrl);
  const fallback = new URL("/", base).href;
  if (/[\\\u0000-\u0020]/.test(url) || url.startsWith("//")) return fallback;
  try {
    const target = new URL(url, base);
    if (target.origin !== base.origin || target.username || target.password ||
        !["/", "/dashboard", "/login", "/change-password"].includes(target.pathname)) return fallback;
    const notice = target.searchParams.get("notice");
    target.search = target.pathname === "/login" && loginNotice(notice) ? new URLSearchParams({ notice: notice! }).toString() : "";
    target.hash = "";
    return target.href;
  } catch {
    return fallback;
  }
}
