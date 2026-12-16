export const isAuthSessionCookie = (name: string) => /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/.test(name);

export function browserSessionCookies(response: Response) {
  const cookies = response.headers.getSetCookie();
  if (!cookies.length) return response;
  const headers = new Headers(response.headers);
  headers.delete("set-cookie");
  for (const cookie of cookies) {
    const equals = cookie.indexOf("=");
    const name = cookie.slice(0, equals);
    const active = equals >= 0 && !["", ";"].includes(cookie.charAt(equals + 1));
    headers.append("set-cookie", isAuthSessionCookie(name) && active
      ? cookie.replace(/;\s*(?:Expires|Max-Age)=[^;]*/gi, "")
      : cookie);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
