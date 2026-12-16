import { handlers } from "@/auth";
import { browserSessionCookies } from "@/lib/session-cookie";
import type { NextRequest } from "next/server";

export async function GET(request: NextRequest) {
  return browserSessionCookies(await handlers.GET(request));
}

export async function POST(request: NextRequest) {
  return browserSessionCookies(await handlers.POST(request));
}
