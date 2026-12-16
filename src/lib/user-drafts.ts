import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import type { Session } from "next-auth";
import { lockBrowserSessionForWrite } from "./browser-session";
import {
  canUseDrafts, draftCapacity, draftIdPattern, draftPayloadVersion, draftRetentionMs,
  encodeDraftPayload, isDraftWorkflow, type DraftWorkflow,
} from "./draft-payload";

type Actor = Session["user"];
type Tx = Prisma.TransactionClient;
export type DraftRef = { id: string; version: number };
export function parseDraftRef(form: FormData): DraftRef | null {
  const id = form.get("draftId");
  const version = form.get("draftVersion");
  if (id === null && version === null) return null;
  return { id: typeof id === "string" ? id : "", version: Number(version) };
}

export function formDraftDigest(form: FormData, fields: Record<string, string>) {
  return createHash("sha256").update(JSON.stringify(Object.values(fields).map(key => String(form.get(key) ?? "")))).digest("hex");
}

export function matchDraftForm(payload: Prisma.JsonValue, form: FormData, fields: Record<string, string>) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
    Object.entries(fields).some(([key, field]) => String(payload[key] ?? "") !== String(form.get(field) ?? ""))) {
    throw new DraftPostingError();
  }
  return payload;
}
export type DraftFailure = "unavailable" | "expired" | "conflict" | "invalid" | "capacity" | "session";
const fail = (reason: DraftFailure) => ({ ok: false as const, reason });
const active = (userId: string, now: Date) => ({ userId, closedAt: null, expiresAt: { gt: now }, schemaVersion: draftPayloadVersion });
const details = { id: true, workflow: true, version: true, savedAt: true, expiresAt: true } as const;

async function lockOwner(tx: Tx, actor: Actor) {
  await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(1431523923, hashtext(${actor.id}))`;
  // Check again after waiting for the owner's other draft operations.
  const session = await lockBrowserSessionForWrite(actor, tx);
  const user = session && await tx.user.findUnique({
    where: { id: actor.id }, select: { mustChangePassword: true, role: true },
  });
  return !!user && !user.mustChangePassword && canUseDrafts(user.role);
}

async function lockDraft(tx: Tx, id: string, owner: string) {
  await tx.$queryRaw`SELECT "id" FROM "UserDraft" WHERE "id" = ${id}::uuid AND "userId" = ${owner} FOR UPDATE`;
  return tx.userDraft.findFirst({ where: { id, userId: owner } });
}

function validRef(ref: DraftRef, minimum: number) {
  return ref && typeof ref.id === "string" && draftIdPattern.test(ref.id) &&
    Number.isSafeInteger(ref.version) && ref.version >= minimum;
}

export async function saveUserDraft(actor: Actor, input: DraftRef & {
  workflow: DraftWorkflow; schemaVersion: number; payload: unknown;
}) {
  if (!validRef(input, 0) || !isDraftWorkflow(input.workflow) || input.schemaVersion !== draftPayloadVersion) return fail("invalid");
  const encoded = encodeDraftPayload(input.workflow, input.payload);
  if (encoded === null) return fail("invalid");
  const payload: Prisma.InputJsonObject = JSON.parse(encoded);
  return prisma.$transaction(async tx => {
    if (!await lockOwner(tx, actor)) return fail("session");
    const row = await lockDraft(tx, input.id, actor.id);
    const now = new Date();
    if (row) {
      if (row.closedAt || row.workflow !== input.workflow || row.schemaVersion !== input.schemaVersion) return fail("unavailable");
      if (row.expiresAt <= now) return fail("expired");
      if (input.version <= row.version && isDeepStrictEqual(row.payload, payload)) {
        return { ok: true as const, draft: { id: row.id, version: row.version, savedAt: row.savedAt } };
      }
      if (row.version !== input.version) return fail("conflict");
      const draft = await tx.userDraft.update({
        where: { userId_id: { userId: actor.id, id: row.id } },
        data: { version: { increment: 1 }, payload, savedAt: now, expiresAt: new Date(+now + draftRetentionMs) },
        select: details,
      });
      return { ok: true as const, draft };
    }
    if (!Object.values(payload).some(value => Array.isArray(value) ? value.length > 0
      : typeof value === "string" ? value.trim().length > 0 : Boolean(value))) return fail("invalid");
    if (input.version !== 0) return fail("unavailable");
    const count = await tx.userDraft.count({ where: { userId: actor.id, closedAt: null, expiresAt: { gt: now } } });
    if (count >= draftCapacity) return fail("capacity");
    const draft = await tx.userDraft.create({
      data: { id: input.id, userId: actor.id, workflow: input.workflow, payload, savedAt: now, createdAt: now,
        expiresAt: new Date(+now + draftRetentionMs) },
      select: details,
    });
    return { ok: true as const, draft };
  });
}

export function listUserDrafts(actor: Actor) {
  return prisma.$queryRaw<{
    id: string; workflow: string; version: number; savedAt: Date; expiresAt: Date; hint: string | null; mode: string | null;
  }[]>`SELECT "id", "workflow", "version", "savedAt", "expiresAt",
    NULLIF(COALESCE("payload"->>'billNumber', ''), '') AS "hint", "payload"->>'recordingMode' AS "mode"
    FROM "UserDraft" WHERE "userId" = ${actor.id} AND "closedAt" IS NULL
      AND "expiresAt" > ${new Date()}::timestamp AND "schemaVersion" = ${draftPayloadVersion}
    ORDER BY "savedAt" DESC, "id" LIMIT ${draftCapacity}`;
}

export function readUserDraft(actor: Actor, id: string, workflow: DraftWorkflow) {
  if (!draftIdPattern.test(id)) return null;
  return prisma.userDraft.findFirst({
    where: { ...active(actor.id, new Date()), id, workflow },
    select: { ...details, payload: true },
  });
}

export function discardUserDraft(actor: Actor, ref: DraftRef) {
  if (!validRef(ref, 1)) return fail("invalid");
  return prisma.$transaction(async tx => {
    if (!await lockOwner(tx, actor)) return fail("session");
    const row = await lockDraft(tx, ref.id, actor.id);
    if (!row || row.closedAt || row.schemaVersion !== draftPayloadVersion) return fail("unavailable");
    const now = new Date();
    if (row.expiresAt <= now) return fail("expired");
    if (row.version !== ref.version) return fail("conflict");
    await retireUserDraft(tx, row, null, now);
    return { ok: true as const };
  });
}

export class DraftPostingError extends Error {
  constructor() {
    super("The saved draft has changed or is unavailable. Review the latest draft before posting.");
  }
}

// Call before the first business write and keep the row locked through retirement.
export async function lockDraftForPosting(tx: Tx, actor: Actor, workflow: DraftWorkflow, ref: DraftRef) {
  if (!validRef(ref, 1) || !await lockOwner(tx, actor)) throw new DraftPostingError();
  const row = await lockDraft(tx, ref.id, actor.id);
  if (!row || row.workflow !== workflow || row.version !== ref.version || row.schemaVersion !== draftPayloadVersion ||
    (row.closedAt ? !row.receipt : row.expiresAt <= new Date())) throw new DraftPostingError();
  return row;
}

export async function retireUserDraft(tx: Tx, row: { userId: string; id: string }, receipt: string | null, now = new Date()) {
  await tx.userDraft.update({ where: { userId_id: { userId: row.userId, id: row.id } },
    data: { closedAt: now, payload: Prisma.DbNull, receipt } });
}

export function cleanExpiredDrafts(batchSize = 250, now = new Date()) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new Error("Invalid draft cleanup batch size.");
  // Keep payload-free tombstones so queued requests cannot recreate retired UUIDs.
  return prisma.$executeRaw`UPDATE "UserDraft" SET "closedAt" = ${now}::timestamp, "payload" = NULL
    WHERE ("userId", "id") IN (SELECT "userId", "id" FROM "UserDraft" WHERE "closedAt" IS NULL AND "expiresAt" <= ${now}::timestamp
      ORDER BY "expiresAt" LIMIT ${batchSize} FOR UPDATE SKIP LOCKED)`;
}
