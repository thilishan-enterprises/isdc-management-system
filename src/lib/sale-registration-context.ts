export type SaleRegistrationContext = { draftId: string | null; draftVersion: number | null };

export function registrationRequestStorageKey(actorId: string, tabContextId: string) {
  return `sale-registration-request:${actorId}:${tabContextId}`;
}

export function registrationRequestLockName(actorId: string, requestKey: string) {
  return `isdc-sale-registration-request:${actorId}:${requestKey.toLowerCase()}`;
}

export function shouldApplyRegistrationStatusResponse(requestedKey: string, activeKey: string) {
  return requestedKey.length > 0 && requestedKey === activeKey;
}

export function registrationStatusRequiresKeyRotation(status: "NOT_FOUND" | "COMPLETED" | "DELETED") {
  return status === "COMPLETED" || status === "DELETED";
}

export function singleFormValue(formData: FormData, name: string): FormDataEntryValue | null {
  const values = formData.getAll(name);
  if (values.length > 1) throw new Error("DUPLICATE_SCALAR_FIELD");
  return values[0] ?? null;
}

export function parseSaleRegistrationContext(draftId: unknown, draftVersion: unknown): SaleRegistrationContext {
  if ((draftId === null) !== (draftVersion === null)) throw new Error("INVALID_DRAFT_CONTEXT");
  if (draftId === null) return { draftId: null, draftVersion: null };
  if (typeof draftId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draftId) ||
      typeof draftVersion !== "string" || !/^[1-9]\d{0,8}$/.test(draftVersion)) throw new Error("INVALID_DRAFT_CONTEXT");
  return { draftId: draftId.toLowerCase(), draftVersion: Number(draftVersion) };
}

export async function saleRegistrationFingerprint(payload: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(["SALE_REGISTRATION_CONTEXT_V1", payload]));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

export type RegistrationCoordinationStatus = "INITIALIZING" | "READY" | "DUPLICATE" | "UNAVAILABLE" | "LOST";
export type RegistrationOwnership = { contextId: string; requestKey: string; status: RegistrationCoordinationStatus };
export type UnresolvedRegistrationMarker = {
  contextId: string;
  key: string;
  fingerprint: string;
  draftId: string | null;
  draftVersion: number | null;
};
export type RegistrationSubmissionDecision = "ALLOW" | "BLOCK_INITIALIZING" | "BLOCK_DUPLICATE" |
  "BLOCK_UNAVAILABLE" | "BLOCK_OWNERSHIP_LOST" | "BLOCK_CONTEXT" | "BLOCK_UNRESOLVED_KEY" |
  "BLOCK_FINGERPRINT" | "BLOCK_DRAFT_CONTEXT";

export function decideRegistrationSubmission(input: {
  coordination: RegistrationCoordinationStatus;
  contextId: string;
  requestKey: string;
  marker?: UnresolvedRegistrationMarker;
  fingerprint: string;
  draftContext?: SaleRegistrationContext;
}) : RegistrationSubmissionDecision {
  if (input.coordination === "INITIALIZING") return "BLOCK_INITIALIZING";
  if (input.coordination === "DUPLICATE") return "BLOCK_DUPLICATE";
  if (input.coordination === "UNAVAILABLE") return "BLOCK_UNAVAILABLE";
  if (input.coordination === "LOST") return "BLOCK_OWNERSHIP_LOST";
  if (!input.contextId || !input.requestKey) return "BLOCK_CONTEXT";
  if (input.marker) {
    if (input.marker.contextId !== input.contextId || input.marker.key !== input.requestKey) return "BLOCK_UNRESOLVED_KEY";
    if (input.marker.fingerprint !== input.fingerprint) return "BLOCK_FINGERPRINT";
    if (input.draftContext && (input.marker.draftId !== input.draftContext.draftId ||
      input.marker.draftVersion !== input.draftContext.draftVersion)) return "BLOCK_DRAFT_CONTEXT";
  }
  return "ALLOW";
}

export function shouldRestoreRegistrationDraft(marker: UnresolvedRegistrationMarker | undefined, contextId: string, draftKey: string) {
  return !marker || (marker.contextId === contextId && marker.key === draftKey);
}

export function isCurrentRegistrationResponse(captured: { contextId: string; requestKey: string }, current: { contextId: string; requestKey: string }) {
  return captured.contextId === current.contextId && captured.requestKey === current.requestKey;
}

export function registrationOwnershipStatus(
  contextOwnership: { contextId: string; status: RegistrationCoordinationStatus },
  requestOwnership: RegistrationOwnership,
  current: { contextId: string; requestKey: string },
): RegistrationCoordinationStatus {
  if (contextOwnership.contextId !== current.contextId) return "INITIALIZING";
  if (contextOwnership.status !== "READY") return contextOwnership.status;
  if (!isCurrentRegistrationResponse(requestOwnership, current)) return "INITIALIZING";
  return requestOwnership.status;
}

export function validateRegistrationDispatch(input: {
  captured: { contextId: string; requestKey: string };
  current: { contextId: string; requestKey: string };
  contextOwnership: { contextId: string; status: RegistrationCoordinationStatus };
  requestOwnership: RegistrationOwnership;
  marker?: UnresolvedRegistrationMarker;
  fingerprint: string;
  draftContext: SaleRegistrationContext;
}) {
  return isCurrentRegistrationResponse(input.captured, input.current) &&
    isCurrentRegistrationResponse(input.captured, input.requestOwnership) && decideRegistrationSubmission({
    coordination: registrationOwnershipStatus(input.contextOwnership, input.requestOwnership, input.current),
    contextId: input.current.contextId,
    requestKey: input.current.requestKey,
    marker: input.marker,
    fingerprint: input.fingerprint,
    draftContext: input.draftContext,
  }) === "ALLOW";
}

export async function holdExclusiveRegistrationContext(
  locks: LockManager | undefined,
  name: string,
  hold: () => Promise<void>,
): Promise<"RELEASED" | "DUPLICATE" | "UNAVAILABLE"> {
  if (!locks) return "UNAVAILABLE";
  try {
    let acquired = false;
    await locks.request(name, { mode: "exclusive", ifAvailable: true }, async lock => {
      if (!lock) return;
      acquired = true;
      await hold();
    });
    return acquired ? "RELEASED" : "DUPLICATE";
  } catch {
    return "UNAVAILABLE";
  }
}
