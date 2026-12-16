import type { DefaultSession } from "next-auth";

type AppRole = "ADMIN" | "STAFF";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      username: string;
      role: AppRole;
      employeeId: string | null;
      sessionVersion?: number;
      authenticatedUntil?: number;
      mustChangePassword?: boolean;
      sessionKey?: string;
      timing?: { at: number; idleUntil: number; now: number; reason: "idle" | "midnight" | "absolute" };
    } & DefaultSession["user"];
  }

  interface User {
    username: string;
    role: AppRole;
    employeeId: string | null;
    sessionVersion: number;
    sessionKey?: string;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    id?: string;
    username?: string;
    role?: AppRole;
    employeeId?: string | null;
    sessionVersion?: number;
    authenticatedUntil?: number;
    sessionKey?: string;
  }
}
