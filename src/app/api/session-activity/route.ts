import { getEligibleSession } from "@/lib/auth-guards";
import { continueBrowserSession } from "@/lib/browser-session";
import { readBoundedJson, sameOrigin } from "@/lib/same-origin-request";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET() {
  const session = await getEligibleSession();
  return session?.user.timing ? reply(session.user.timing) : reply(null, 401);
}

export async function POST(request: Request) {
  if (!sameOrigin(request) ||
      request.headers.get("content-type") !== "application/json") return reply(null, 403);
  const session = await getEligibleSession();
  if (!session?.user.sessionKey) return reply(null, 401);
  const body = await readBoundedJson(request, 512);
  if (!body || typeof body !== "object" || !("idleUntil" in body) ||
    typeof body.idleUntil !== "number" || !Number.isSafeInteger(body.idleUntil) ||
    !("explicit" in body) || typeof body.explicit !== "boolean") return reply(null, 400);
  const timing = await continueBrowserSession(session.user, body.idleUntil, body.explicit);
  return timing ? reply(timing) : reply(null, 401);
}

