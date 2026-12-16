"use server";

import { canUseDrafts, isDraftWorkflow, type DraftWorkflow } from "@/lib/draft-payload";
import { discardUserDraft, listUserDrafts, readUserDraft, type DraftRef } from "@/lib/user-drafts";
import { getActiveSession } from "@/lib/auth-guards";

async function getDraftActor() {
  const session = await getActiveSession();
  return session && canUseDrafts(session.user.role) ? session.user : null;
}

export async function listDrafts() {
  const actor = await getDraftActor();
  return actor ? listUserDrafts(actor) : null;
}

export async function loadDraft(id: string, workflow: DraftWorkflow) {
  const actor = await getDraftActor();
  return actor && typeof id === "string" && isDraftWorkflow(workflow) ? readUserDraft(actor, id, workflow) : null;
}

export async function discardDraft(ref: DraftRef) {
  const actor = await getDraftActor();
  return actor ? discardUserDraft(actor, ref) : { ok: false as const, reason: "session" as const };
}
