import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { cookies } from "next/headers";
import { AsyncLocalStorage } from "node:async_hooks";
import { protectedSignIn } from "@/lib/sign-in-security";
import { observeBrowserSession, terminateBrowserSession } from "@/lib/browser-session";
import { effectiveExpiry } from "@/lib/session-policy";
import { isAuthSessionCookie } from "@/lib/session-cookie";
import { safeAuthDestination, type LoginRole } from "@/lib/login-policy";

const successfulSignIn = new AsyncLocalStorage<{ account?: { username: string; role: LoginRole } }>();

const nextAuth = NextAuth(request => ({
  pages: { signIn: "/login", error: "/login" },
  providers: [
    Credentials({
      name: "Username and Password",

      credentials: {
        username: {
          label: "Username",
          type: "text",
        },
        password: {
          label: "Password",
          type: "password",
        },
        role: { label: "Account type", type: "text" },
      },

      async authorize(credentials, incoming) {
        const user = await protectedSignIn(credentials?.username, credentials?.password, credentials?.role, incoming.headers);
        const result = successfulSignIn.getStore();
        if (user && result) result.account = { username: user.username, role: user.role };
        return user;
      },
    }),
  ],

  session: {
    strategy: "jwt",
    maxAge: 24 * 60 * 60,
  },

  events: {
    async signOut(message) {
      if ("token" in message) await terminateBrowserSession(message.token?.sessionKey);
    },
  },
  callbacks: {
    redirect: ({ url, baseUrl }) => safeAuthDestination(url, baseUrl),
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.username = user.username;
        token.role = user.role;
        token.employeeId = user.employeeId;
        token.sessionVersion = user.sessionVersion;
        token.sessionKey = user.sessionKey;
        return token;
      }

      return await observeBrowserSession(token) ? token : null;
    },

    async session({ session, token }) {
      session.user.id = String(token.id ?? token.sub ?? "");
      session.user.username = String(token.username ?? session.user.name ?? "");

      const role = token.role;
      session.user.role = role === "ADMIN" || role === "STAFF" ? role : "STAFF";

      const employeeId = token.employeeId;
      session.user.employeeId =
        typeof employeeId === "string" ? employeeId : null;
      session.user.sessionVersion = typeof token.sessionVersion === "number" ? token.sessionVersion : -1;
      const row = await observeBrowserSession(token);
      if (!row) throw new Error("Session is no longer valid.");
      const expiry = effectiveExpiry(row);
      session.user.authenticatedUntil = expiry.at;
      session.user.timing = { ...expiry, idleUntil: +row.idleUntil, now: Date.now() };
      if (!request) session.user.sessionKey = token.sessionKey;
      return { ...session, expires: new Date(expiry.at).toISOString() };
    },
  },
}));

export const { handlers, auth, signOut } = nextAuth;

export async function signInWithCredentials(username: string, password: string, role: string) {
  const result: { account?: { username: string; role: LoginRole } } = {};
  await successfulSignIn.run(result, () => nextAuth.signIn("credentials", { username, password, role, redirectTo: "/", redirect: false }));
  const jar = await cookies();
  for (const cookie of jar.getAll()) {
    if (cookie.value && isAuthSessionCookie(cookie.name)) {
      jar.set(cookie.name, cookie.value, {
        secure: cookie.name.startsWith("__Secure-"), httpOnly: true, sameSite: "lax", path: "/",
      });
    }
  }
  if (!result.account) throw new Error("Sign-in confirmation unavailable.");
  return result.account;
}
