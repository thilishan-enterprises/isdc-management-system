import { getActiveSession } from "@/lib/auth-guards";
import { canUseDrafts, collectionDraftBytes, isDraftWorkflow } from "@/lib/draft-payload";
import { readBoundedJson, sameOrigin } from "@/lib/same-origin-request";
import { saveUserDraft } from "@/lib/user-drafts";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  if (!sameOrigin(request) || request.headers.get("content-type") !== "application/json") {
    return reply({ ok: false, reason: "invalid" }, 403);
  }
  const session = await getActiveSession();
  if (!session || !canUseDrafts(session.user.role)) return reply({ ok: false, reason: "session" }, 401);
  const input = await readBoundedJson(request, collectionDraftBytes + 1024);
  if (!input || typeof input !== "object" || !("id" in input) || typeof input.id !== "string" ||
    !("version" in input) || typeof input.version !== "number" ||
    !("schemaVersion" in input) || typeof input.schemaVersion !== "number" ||
    !("workflow" in input) || !isDraftWorkflow(input.workflow) || !("payload" in input)) {
    return reply({ ok: false, reason: "invalid" }, 400);
  }
  try {
    return reply(await saveUserDraft(session.user, {
      id: input.id, version: input.version, schemaVersion: input.schemaVersion, workflow: input.workflow, payload: input.payload,
    }));
  } catch {
    return reply({ ok: false, reason: "network" }, 503);
  }
}
