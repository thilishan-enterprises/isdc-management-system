import assert from "node:assert/strict";
import test from "node:test";
import { applySaleDriverDecisionOnce, beginSaleRegistrationAttempt, finalizeSaleRegistrationAttempt, isSaleRegistrationReceiptConflictDetails, parseSaleDriverIntent, runSaleRegistrationTransactionWithRetry, runSaleVehicleRegistrationEffects, saleRegistrationPayloadDigest, saleRegistrationReplayDisposition, saleRegistrationVehicleOutcome, saleVehicleWritesEnabled, validateSaleRegistrationRequestKey } from "./sale-registration-idempotency";
import { decideRegistrationSubmission, holdExclusiveRegistrationContext, isCurrentRegistrationResponse, parseSaleRegistrationContext, registrationOwnershipStatus, registrationRequestLockName, registrationRequestStorageKey, registrationStatusRequiresKeyRotation, saleRegistrationFingerprint, shouldApplyRegistrationStatusResponse, shouldRestoreRegistrationDraft, singleFormValue, validateRegistrationDispatch } from "./sale-registration-context";

test("SaleVehicle release gate enables only for exact true", () => {
  for (const value of [undefined, "", "TRUE", "1", "yes", " true", "false"]) assert.equal(saleVehicleWritesEnabled(value), false);
  assert.equal(saleVehicleWritesEnabled("true"), true);
});

test("registration request keys require a UUIDv4", () => {
  assert.equal(validateSaleRegistrationRequestKey("123e4567-e89b-42d3-a456-426614174000"), true);
  assert.equal(validateSaleRegistrationRequestKey("123e4567-e89b-12d3-a456-426614174000"), false);
  assert.equal(validateSaleRegistrationRequestKey(null), false);
});

test("versioned digest is deterministic and sensitive to material request intent", () => {
  const payload = { billNumber: "B-1", driverDecision: { supplied: false, value: null }, vehicleId: null };
  assert.equal(saleRegistrationPayloadDigest(payload), saleRegistrationPayloadDigest(payload));
  assert.notEqual(saleRegistrationPayloadDigest(payload), saleRegistrationPayloadDigest({ ...payload, vehicleId: "vehicle-1" }));
  assert.notEqual(saleRegistrationPayloadDigest(payload), saleRegistrationPayloadDigest({ ...payload, driverDecision: { supplied: true, value: "" } }));
});

test("driver decision parser distinguishes omitted, empty, valid, and malformed values", () => {
  assert.deepEqual(parseSaleDriverIntent(null), { valid: true, supplied: false, decision: null });
  assert.deepEqual(parseSaleDriverIntent(""), { valid: true, supplied: true, decision: null });
  assert.equal(parseSaleDriverIntent("assign").decision, "assign");
  assert.equal(parseSaleDriverIntent("unsupported").valid, false);
  assert.equal(parseSaleDriverIntent({}).valid, false);
});

test("vehicle registration outcome keeps duty and association independent", () => {
  assert.deepEqual(saleRegistrationVehicleOutcome(false, null, false), { valid: true, association: false, linked: false });
  assert.deepEqual(saleRegistrationVehicleOutcome(true, null, false), { valid: true, association: true, linked: false });
  assert.deepEqual(saleRegistrationVehicleOutcome(false, "assign", true), { valid: true, association: false, linked: false });
  assert.deepEqual(saleRegistrationVehicleOutcome(true, "assign", true), { valid: true, association: true, linked: true });
  assert.equal(saleRegistrationVehicleOutcome(true, "suggested", false).valid, false);
  assert.equal(saleRegistrationVehicleOutcome(true, "decline", false).valid, false);
  assert.deepEqual(saleRegistrationVehicleOutcome(true, null, true), { valid: true, association: true, linked: false });
});

test("receipt replay distinguishes new, exact, conflicting, and deleted submissions", () => {
  assert.equal(saleRegistrationReplayDisposition(null, "a".repeat(64)), "NEW");
  assert.equal(saleRegistrationReplayDisposition({ payloadVersion: 2, payloadDigest: "a".repeat(64), saleId: "sale-1" }, "a".repeat(64)), "COMPLETED");
  assert.equal(saleRegistrationReplayDisposition({ payloadVersion: 2, payloadDigest: "a".repeat(64), saleId: null }, "a".repeat(64)), "DELETED");
  assert.equal(saleRegistrationReplayDisposition({ payloadVersion: 1, payloadDigest: "a".repeat(64), saleId: "sale-1" }, "b".repeat(64)), "CONFLICT");
  assert.equal(saleRegistrationReplayDisposition({ payloadVersion: 0, payloadDigest: "a".repeat(64), saleId: "sale-1" }, "a".repeat(64)), "CONFLICT");
});

test("submitted draft identity and version are canonical and material", () => {
  const first = parseSaleRegistrationContext("123e4567-e89b-42d3-a456-426614174000", "4");
  assert.deepEqual(first, { draftId: "123e4567-e89b-42d3-a456-426614174000", draftVersion: 4 });
  assert.deepEqual(parseSaleRegistrationContext(null, null), { draftId: null, draftVersion: null });
  assert.throws(() => parseSaleRegistrationContext(null, "1"));
  assert.throws(() => parseSaleRegistrationContext(first.draftId, "0"));
  assert.notEqual(saleRegistrationPayloadDigest({ submittedDraft: first }),
    saleRegistrationPayloadDigest({ submittedDraft: { ...first, draftVersion: 5 } }));
  assert.notEqual(saleRegistrationPayloadDigest({ submittedDraft: first }),
    saleRegistrationPayloadDigest({ submittedDraft: { draftId: "123e4567-e89b-42d3-a456-426614174001", draftVersion: 4 } }));
  assert.notEqual(saleRegistrationPayloadDigest({ submittedDraft: { draftId: null, draftVersion: null } }),
    saleRegistrationPayloadDigest({ submittedDraft: first }));
});

test("duplicate scalar form fields reject while product-line fields stay multi-valued by contract", () => {
  const form = new FormData();
  form.append("vehicleId", "vehicle-a");
  assert.equal(singleFormValue(form, "vehicleId"), "vehicle-a");
  form.append("vehicleId", "vehicle-b");
  assert.throws(() => singleFormValue(form, "vehicleId"), /DUPLICATE_SCALAR_FIELD/);
  form.append("items", "line-a");
  form.append("items", "line-b");
  assert.deepEqual(form.getAll("items"), ["line-a", "line-b"]);
});

test("request context lifecycle keeps uncertain identity and blocks changed or duplicated contexts", () => {
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context", requestKey: "key", fingerprint: "a" }), "ALLOW");
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context", requestKey: "key", fingerprint: "b",
    marker: { contextId: "context", key: "key", fingerprint: "a", draftId: null, draftVersion: null } }), "BLOCK_FINGERPRINT");
  assert.equal(decideRegistrationSubmission({ coordination: "DUPLICATE", contextId: "context", requestKey: "key", fingerprint: "a" }), "BLOCK_DUPLICATE");
});

test("client fingerprint stores a digest without retaining the payload", async () => {
  const payload = { requestKey: "key", total: "100.00" };
  const fingerprint = await saleRegistrationFingerprint(payload);
  assert.match(fingerprint, /^[0-9a-f]{64}$/);
  assert.notEqual(fingerprint, JSON.stringify(payload));
});

test("production registration boundary orders request lock, receipt lookup, gate, then business writes", async () => {
  const order: string[] = [];
  const outcome = await beginSaleRegistrationAttempt({
    lockRequest: async () => { order.push("lock"); },
    readReceipt: async () => { order.push("receipt"); return null; },
    digest: "a".repeat(64), vehicleSelected: true, driverDecision: null, vehicleWritesEnabled: true,
  });
  if (outcome === "NEW") order.push("business");
  assert.deepEqual(order, ["lock", "receipt", "business"]);
});

test("production registration boundary covers disabled gate and no-vehicle compatibility", async () => {
  const order: string[] = [];
  await assert.rejects(beginSaleRegistrationAttempt({
    lockRequest: async () => { order.push("lock"); }, readReceipt: async () => { order.push("receipt"); return null; },
    digest: "a".repeat(64), vehicleSelected: true, driverDecision: null, vehicleWritesEnabled: false,
  }), /SALE_VEHICLE_WRITES_DISABLED/);
  assert.deepEqual(order, ["lock", "receipt"]);
  const noVehicle = await beginSaleRegistrationAttempt({
    lockRequest: async () => {}, readReceipt: async () => null, digest: "a".repeat(64), vehicleSelected: false,
    driverDecision: null, vehicleWritesEnabled: false,
  });
  assert.equal(noVehicle, "NEW");
});

test("production registration boundary replays exact live/deleted receipts and conflicts before business state", async () => {
  const events: string[] = [];
  const base = { lockRequest: async () => { events.push("lock"); }, digest: "a".repeat(64), vehicleSelected: true,
    driverDecision: null as null, vehicleWritesEnabled: false };
  const completed = await beginSaleRegistrationAttempt({ ...base, readReceipt: async () => {
    events.push("receipt"); return { payloadVersion: 2, payloadDigest: "a".repeat(64), saleId: "sale", };
  } });
  assert.equal(completed, "COMPLETED");
  const deleted = await beginSaleRegistrationAttempt({ ...base, readReceipt: async () => ({
    payloadVersion: 2, payloadDigest: "a".repeat(64), saleId: null,
  }) });
  assert.equal(deleted, "DELETED");
  await assert.rejects(beginSaleRegistrationAttempt({ ...base, readReceipt: async () => ({
    payloadVersion: 2, payloadDigest: "b".repeat(64), saleId: "sale",
  }) }), /REGISTRATION_IDEMPOTENCY_CONFLICT/);
  assert.equal(events.filter(item => item === "receipt").length, 1);
});

test("production registration boundary rejects vehicle plus decline before any later operation", async () => {
  const order: string[] = [];
  await assert.rejects(beginSaleRegistrationAttempt({
    lockRequest: async () => { order.push("lock"); }, readReceipt: async () => { order.push("receipt"); return null; },
    digest: "a".repeat(64), vehicleSelected: true, driverDecision: "decline", vehicleWritesEnabled: true,
  }), /VEHICLE_REQUIRES_DRIVER/);
  assert.deepEqual(order, ["lock", "receipt"]);
});

test("production driver decision path is invoked exactly once only for explicit supported intent", async () => {
  for (const decision of [null, "assign", "suggested", "decline"] as const) {
    let calls = 0;
    const applied = await applySaleDriverDecisionOnce(decision, async received => {
      calls += 1;
      assert.equal(received, decision);
    });
    assert.equal(calls, decision ? 1 : 0);
    assert.equal(applied, Boolean(decision));
  }
});

test("production registration effects persist all four duty and vehicle combinations", async () => {
  const cases = [
    { decision: null, vehicleSelected: false, assigned: false, expected: [0, 0, false] },
    { decision: null, vehicleSelected: true, assigned: false, expected: [0, 1, false] },
    { decision: "assign", vehicleSelected: false, assigned: true, expected: [1, 0, false] },
    { decision: "assign", vehicleSelected: true, assigned: true, expected: [1, 1, true] },
  ] as const;
  for (const entry of cases) {
    let decisions = 0;
    let persisted = 0;
    const result = await runSaleVehicleRegistrationEffects({
      decision: entry.decision, vehicleSelected: entry.vehicleSelected,
      applyDecision: async () => { decisions += 1; }, readAssignedDuty: async () => entry.assigned,
      persistVehicle: async () => { persisted += 1; },
    });
    assert.deepEqual([decisions, persisted, result.linked], entry.expected);
  }
});

test("duty off with an already assigned day stays descriptive and does not inspect the day", async () => {
  let read = 0;
  let linked = true;
  const result = await runSaleVehicleRegistrationEffects({ decision: null, vehicleSelected: true,
    applyDecision: async () => {}, readAssignedDuty: async () => { read += 1; return true; },
    persistVehicle: async outcome => { linked = outcome.linked; } });
  assert.equal(read, 0);
  assert.equal(linked, false);
  assert.equal(result.association, true);
});

test("suggested duty links only when the existing decision path reports assigned", async () => {
  let linked = false;
  const assigned = await runSaleVehicleRegistrationEffects({ decision: "suggested", vehicleSelected: true,
    applyDecision: async () => {}, readAssignedDuty: async () => true,
    persistVehicle: async outcome => { linked = outcome.linked; } });
  assert.equal(assigned.linked, true);
  assert.equal(linked, true);
  await assert.rejects(runSaleVehicleRegistrationEffects({ decision: "suggested", vehicleSelected: true,
    applyDecision: async () => {}, readAssignedDuty: async () => false, persistVehicle: async () => assert.fail("must not persist") }),
  /VEHICLE_REQUIRES_DRIVER/);
});

test("decline remains supported without a vehicle and rejects with a vehicle after one decision call", async () => {
  let calls = 0;
  const result = await runSaleVehicleRegistrationEffects({ decision: "decline", vehicleSelected: false,
    applyDecision: async () => { calls += 1; }, readAssignedDuty: async () => false,
    persistVehicle: async () => assert.fail("no vehicle") });
  assert.equal(calls, 1);
  assert.equal(result.association, false);
  await assert.rejects(runSaleVehicleRegistrationEffects({ decision: "decline", vehicleSelected: true,
    applyDecision: async () => { calls += 1; }, readAssignedDuty: async () => false,
    persistVehicle: async () => assert.fail("invalid vehicle outcome") }), /VEHICLE_REQUIRES_DRIVER/);
  assert.equal(calls, 2);
});

test("association source/event/audit failure propagates and stops later persistence", async () => {
  for (const failedStep of ["aggregate", "source", "event", "audit"] as const) {
    const steps: string[] = [];
    await assert.rejects(runSaleVehicleRegistrationEffects({ decision: "assign", vehicleSelected: true,
      applyDecision: async () => { steps.push("duty"); }, readAssignedDuty: async () => true,
      persistVehicle: async () => {
        for (const step of ["aggregate", "source", "event", "audit"] as const) {
          steps.push(step);
          if (step === failedStep) throw new Error(step);
        }
      } }), new RegExp(failedStep));
    assert.equal(steps.includes("audit"), failedStep === "audit");
  }
});

test("receipt insert failure prevents draft retirement and later failures propagate", async () => {
  const order: string[] = [];
  await assert.rejects(finalizeSaleRegistrationAttempt({
    insertReceipt: async () => { order.push("receipt"); throw new Error("receipt"); },
    retireDraft: async () => { order.push("retire"); } }), /receipt/);
  assert.deepEqual(order, ["receipt"]);
  order.length = 0;
  await assert.rejects(finalizeSaleRegistrationAttempt({
    insertReceipt: async () => { order.push("receipt"); }, retireDraft: async () => { order.push("retire"); throw new Error("retire"); } }), /retire/);
  assert.deepEqual(order, ["receipt", "retire"]);
});

test("only the named receipt uniqueness conflict is retryable; unrelated uniqueness remains distinct", () => {
  assert.equal(isSaleRegistrationReceiptConflictDetails({ code: "P2002", target: ["actorId", "requestKey"] }), true);
  assert.equal(isSaleRegistrationReceiptConflictDetails({ code: "P2002", target: ["billNumber"] }), false);
  assert.equal(isSaleRegistrationReceiptConflictDetails({ code: "P2010", constraint: "SaleRegistrationSubmission_actorId_requestKey_key" }), true);
  assert.equal(isSaleRegistrationReceiptConflictDetails({ code: "P2010", constraint: "Sale_billNumber_key" }), false);
  assert.equal(isSaleRegistrationReceiptConflictDetails({ code: "P2034", target: [] }), false);
});

test("recognized serialization conflict reruns the entire registration transaction attempt", async () => {
  let attempts = 0;
  const committed = await runSaleRegistrationTransactionWithRetry(async () => {
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error("serialization"), { code: "40001" });
    return `receipt-${attempts}`;
  }, error => error instanceof Error && "code" in error && error.code === "40001", 3);
  assert.equal(committed, "receipt-2");
  assert.equal(attempts, 2);
});

test("unrelated transaction errors are not retried and retry attempts stay bounded", async () => {
  let attempts = 0;
  await assert.rejects(runSaleRegistrationTransactionWithRetry(async () => {
    attempts += 1;
    throw Object.assign(new Error("unique"), { code: "P2002" });
  }, error => error instanceof Error && "code" in error && error.code === "40001", 3), /unique/);
  assert.equal(attempts, 1);
  attempts = 0;
  await assert.rejects(runSaleRegistrationTransactionWithRetry(async () => {
    attempts += 1;
    throw Object.assign(new Error("serialization"), { code: "40001" });
  }, error => error instanceof Error && "code" in error && error.code === "40001", 3), /serialization/);
  assert.equal(attempts, 3);
});

test("independent tab contexts and authenticated actors have distinct request storage keys", () => {
  assert.notEqual(registrationRequestStorageKey("actor-a", "tab-a"), registrationRequestStorageKey("actor-a", "tab-b"));
  assert.notEqual(registrationRequestStorageKey("actor-a", "tab-a"), registrationRequestStorageKey("actor-b", "tab-a"));
});

test("restoring another draft targets only the active tab request context", () => {
  const first = registrationRequestStorageKey("actor", "tab-a");
  const second = registrationRequestStorageKey("actor", "tab-b");
  assert.notEqual(first, second);
  assert.equal(first.endsWith(":uncertain"), false);
  assert.equal(second.endsWith(":uncertain"), false);
});

test("NOT_FOUND status never authorizes request-key rotation", () => {
  assert.equal(registrationStatusRequiresKeyRotation("NOT_FOUND"), false);
  assert.equal(registrationStatusRequiresKeyRotation("COMPLETED"), true);
  assert.equal(registrationStatusRequiresKeyRotation("DELETED"), true);
});

test("late registration status responses cannot replace a newer active key", () => {
  assert.equal(shouldApplyRegistrationStatusResponse("older-key", "newer-key"), false);
  assert.equal(shouldApplyRegistrationStatusResponse("same-key", "same-key"), true);
  assert.equal(shouldApplyRegistrationStatusResponse("", ""), false);
});

test("a duplicated unresolved request context is blocked without rotating its key", () => {
  const originalKey = "123e4567-e89b-42d3-a456-426614174000";
  const decision = decideRegistrationSubmission({ coordination: "DUPLICATE", contextId: "context", requestKey: originalKey, fingerprint: "same",
    marker: { contextId: "context", key: originalKey, fingerprint: "same", draftId: null, draftVersion: null } });
  assert.equal(decision, "BLOCK_DUPLICATE");
  assert.equal(originalKey, "123e4567-e89b-42d3-a456-426614174000");
});

test("retry context preserves original submitted draft version rather than a newly loaded version", () => {
  const original = parseSaleRegistrationContext("123e4567-e89b-42d3-a456-426614174000", "7");
  const refreshed = parseSaleRegistrationContext("123e4567-e89b-42d3-a456-426614174000", "8");
  assert.notEqual(saleRegistrationPayloadDigest({ submittedDraft: original }), saleRegistrationPayloadDigest({ submittedDraft: refreshed }));
});

test("a failed receipt persistence step cannot be interpreted as completed replay", async () => {
  let receiptInserted = false;
  await assert.rejects(finalizeSaleRegistrationAttempt({
    insertReceipt: async () => { throw new Error("receipt constraint"); }, retireDraft: async () => { receiptInserted = true; } }), /receipt constraint/);
  assert.equal(receiptInserted, false);
});

test("NOT_FOUND leaves the original request key available for an exact safe retry", () => {
  const original = "123e4567-e89b-42d3-a456-426614174000";
  const status = "NOT_FOUND" as const;
  const afterLookup = registrationStatusRequiresKeyRotation(status) ? "new-key" : original;
  assert.equal(afterLookup, original);
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context", requestKey: afterLookup, fingerprint: "digest",
    marker: { contextId: "context", key: afterLookup, fingerprint: "digest", draftId: null, draftVersion: null } }), "ALLOW");
});

const unresolvedMarker = { contextId: "context-a", key: "request-a", fingerprint: "fingerprint-a", draftId: "draft-a", draftVersion: 4 };

test("unresolved marker permits only the matching active request identity", () => {
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context-a", requestKey: "request-a",
    marker: unresolvedMarker, fingerprint: "fingerprint-a" }), "ALLOW");
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context-a", requestKey: "request-b",
    marker: unresolvedMarker, fingerprint: "fingerprint-a" }), "BLOCK_UNRESOLVED_KEY");
});

test("draft restoration cannot replace an unresolved marker request key", () => {
  assert.equal(shouldRestoreRegistrationDraft(unresolvedMarker, "context-a", "request-a"), true);
  assert.equal(shouldRestoreRegistrationDraft(unresolvedMarker, "context-a", "request-b"), false);
  assert.equal(shouldRestoreRegistrationDraft(unresolvedMarker, "context-b", "request-a"), false);
});

test("changed fingerprints and changed submitted draft contexts reject exact retry", () => {
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context-a", requestKey: "request-a",
    marker: unresolvedMarker, fingerprint: "changed" }), "BLOCK_FINGERPRINT");
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context-a", requestKey: "request-a",
    marker: unresolvedMarker, fingerprint: "fingerprint-a", draftContext: { draftId: "draft-a", draftVersion: 5 } }), "BLOCK_DRAFT_CONTEXT");
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context-a", requestKey: "request-a",
    marker: unresolvedMarker, fingerprint: "fingerprint-a", draftContext: { draftId: "draft-a", draftVersion: 4 } }), "ALLOW");
});

test("NOT_FOUND preserves the unresolved marker and does not relax submission protection", () => {
  assert.equal(registrationStatusRequiresKeyRotation("NOT_FOUND"), false);
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context-a", requestKey: "request-b",
    marker: unresolvedMarker, fingerprint: "fingerprint-a" }), "BLOCK_UNRESOLVED_KEY");
});

test("stale completion response cannot resolve a newer request context", () => {
  assert.equal(isCurrentRegistrationResponse({ contextId: "context-a", requestKey: "request-a" },
    { contextId: "context-b", requestKey: "request-b" }), false);
});

test("submission decision fails closed until exclusive ownership is ready", () => {
  const base = { contextId: "context-a", requestKey: "request-a", fingerprint: "fingerprint-a" };
  assert.equal(decideRegistrationSubmission({ ...base, coordination: "INITIALIZING" }), "BLOCK_INITIALIZING");
  assert.equal(decideRegistrationSubmission({ ...base, coordination: "DUPLICATE" }), "BLOCK_DUPLICATE");
  assert.equal(decideRegistrationSubmission({ ...base, coordination: "UNAVAILABLE" }), "BLOCK_UNAVAILABLE");
  assert.equal(decideRegistrationSubmission({ ...base, coordination: "LOST" }), "BLOCK_OWNERSHIP_LOST");
  assert.equal(decideRegistrationSubmission({ ...base, coordination: "READY" }), "ALLOW");
});

test("exclusive registration ownership adapter confirms one owner and rejects an inherited duplicate", async () => {
  let holdCalled = false;
  const acquiredLocks = { request: async (_name: string, _options: unknown, callback: (lock: object) => Promise<void>) => callback({}) } as unknown as LockManager;
  const duplicateLocks = { request: async (_name: string, _options: unknown, callback: (lock: null) => Promise<void>) => callback(null) } as unknown as LockManager;
  assert.equal(await holdExclusiveRegistrationContext(acquiredLocks, "sale-context-a", async () => { holdCalled = true; }), "RELEASED");
  assert.equal(holdCalled, true);
  assert.equal(await holdExclusiveRegistrationContext(duplicateLocks, "sale-context-a", async () => assert.fail("duplicate acquired ownership")), "DUPLICATE");
  assert.equal(await holdExclusiveRegistrationContext(undefined, "sale-context-a", async () => assert.fail("unsupported browser acquired ownership")), "UNAVAILABLE");
});

test("registration ownership errors fail closed and independent contexts remain isolated", async () => {
  const brokenLocks = { request: async () => { throw new Error("lock unavailable"); } } as unknown as LockManager;
  assert.equal(await holdExclusiveRegistrationContext(brokenLocks, "sale-context-a", async () => {}), "UNAVAILABLE");
  assert.notEqual(registrationRequestStorageKey("actor", "tab-a"), registrationRequestStorageKey("actor", "tab-b"));
});

test("dispatch validation rejects changed active identity and unresolved marker", () => {
  const marker = unresolvedMarker;
  const base = { captured: { contextId: "context-a", requestKey: "request-a" },
    contextOwnership: { contextId: "context-a", status: "READY" as const },
    requestOwnership: { contextId: "context-a", requestKey: "request-a", status: "READY" as const },
    marker, fingerprint: "fingerprint-a", draftContext: { draftId: "draft-a", draftVersion: 4 } };
  assert.equal(validateRegistrationDispatch({ ...base, current: { contextId: "context-a", requestKey: "request-a" } }), true);
  assert.equal(validateRegistrationDispatch({ ...base, current: { contextId: "context-a", requestKey: "request-b" } }), false);
  assert.equal(validateRegistrationDispatch({ ...base, captured: { contextId: "context-b", requestKey: "request-a" },
    current: { contextId: "context-a", requestKey: "request-a" } }), false);
  assert.equal(validateRegistrationDispatch({ ...base, requestOwnership: { contextId: "context-a", requestKey: "request-b", status: "READY" },
    current: { contextId: "context-a", requestKey: "request-a" } }), false);
  assert.equal(validateRegistrationDispatch({ ...base, current: { contextId: "context-a", requestKey: "request-a" }, fingerprint: "changed" }), false);
});

test("request lock identity is shared across tab contexts for the same actor and key", () => {
  const firstTabRequestKey = registrationRequestLockName("actor-a", "REQUEST-A");
  const secondTabRequestKey = registrationRequestLockName("actor-a", "request-a");
  assert.equal(firstTabRequestKey, secondTabRequestKey);
  assert.notEqual(firstTabRequestKey, registrationRequestLockName("actor-a", "request-b"));
  assert.notEqual(firstTabRequestKey, registrationRequestLockName("actor-b", "request-a"));
});

test("independent contexts with the same request key contend while different keys remain usable", async () => {
  const held = new Set<string>();
  const locks = { request: async (name: string, _options: unknown, callback: (lock: object | null) => Promise<void>) => {
    if (held.has(name)) return callback(null);
    held.add(name);
    try { await callback({}); } finally { held.delete(name); }
  } } as unknown as LockManager;
  let releaseFirst!: () => void;
  let firstAcquired!: () => void;
  const firstReady = new Promise<void>(resolve => { firstAcquired = resolve; });
  const firstHold = new Promise<void>(resolve => { releaseFirst = resolve; });
  const first = holdExclusiveRegistrationContext(locks, registrationRequestLockName("actor-a", "request-a"), async () => {
    assert.equal(registrationOwnershipStatus({ contextId: "tab-a", status: "READY" },
      { contextId: "tab-a", requestKey: "request-a", status: "READY" },
      { contextId: "tab-a", requestKey: "request-a" }), "READY");
    firstAcquired();
    await firstHold;
  });
  await firstReady;
  assert.equal(await holdExclusiveRegistrationContext(locks, registrationRequestLockName("actor-a", "request-a"), async () => {}), "DUPLICATE");
  assert.equal(registrationOwnershipStatus({ contextId: "tab-b", status: "READY" },
    { contextId: "tab-b", requestKey: "request-a", status: "DUPLICATE" },
    { contextId: "tab-b", requestKey: "request-a" }), "DUPLICATE");
  let secondKeyReady!: () => void;
  const secondReady = new Promise<void>(resolve => { secondKeyReady = resolve; });
  let releaseSecond!: () => void;
  const secondHold = new Promise<void>(resolve => { releaseSecond = resolve; });
  const second = holdExclusiveRegistrationContext(locks, registrationRequestLockName("actor-a", "request-b"), async () => {
    secondKeyReady();
    await secondHold;
  });
  await secondReady;
  assert.equal(registrationOwnershipStatus({ contextId: "tab-a", status: "READY" },
    { contextId: "tab-a", requestKey: "request-a", status: "READY" },
    { contextId: "tab-b", requestKey: "request-a" }), "INITIALIZING");
  releaseFirst(); releaseSecond();
  assert.equal(await first, "RELEASED");
  assert.equal(await second, "RELEASED");
});

test("restoring a request key invalidates readiness until that exact key is owned", () => {
  const tabOwnership = { contextId: "tab-a", status: "READY" as const };
  const oldKeyOwnership = { contextId: "tab-a", requestKey: "request-a", status: "READY" as const };
  assert.equal(registrationOwnershipStatus(tabOwnership, oldKeyOwnership, { contextId: "tab-a", requestKey: "request-b" }), "INITIALIZING");
  assert.equal(registrationOwnershipStatus(tabOwnership,
    { contextId: "tab-a", requestKey: "request-b", status: "DUPLICATE" },
    { contextId: "tab-a", requestKey: "request-b" }), "DUPLICATE");
  assert.equal(registrationOwnershipStatus(tabOwnership,
    { contextId: "tab-a", requestKey: "request-b", status: "READY" },
    { contextId: "tab-a", requestKey: "request-b" }), "READY");
});

test("stale ownership callbacks cannot enable dispatch for a different request key", () => {
  const captured = { contextId: "tab-a", requestKey: "request-b" };
  const requestOwnership = { contextId: "tab-a", requestKey: "request-a", status: "READY" as const };
  assert.equal(registrationOwnershipStatus({ contextId: "tab-a", status: "READY" }, requestOwnership, captured), "INITIALIZING");
  assert.equal(validateRegistrationDispatch({ captured, current: captured,
    contextOwnership: { contextId: "tab-a", status: "READY" }, requestOwnership,
    fingerprint: "fingerprint-b", draftContext: { draftId: null, draftVersion: null } }), false);
});

test("releasing a previous request lock cannot release ownership of the current key", async () => {
  const held = new Set<string>();
  const locks = { request: async (name: string, _options: unknown, callback: (lock: object | null) => Promise<void>) => {
    if (held.has(name)) return callback(null);
    held.add(name);
    try { await callback({}); } finally { held.delete(name); }
  } } as unknown as LockManager;
  let releasePrevious!: () => void;
  let previousReady!: () => void;
  const previousAcquired = new Promise<void>(resolve => { previousReady = resolve; });
  const previousHold = new Promise<void>(resolve => { releasePrevious = resolve; });
  const previous = holdExclusiveRegistrationContext(locks, registrationRequestLockName("actor-a", "request-a"), async () => {
    previousReady(); await previousHold;
  });
  await previousAcquired;
  let releaseCurrent!: () => void;
  let currentReady!: () => void;
  const currentAcquired = new Promise<void>(resolve => { currentReady = resolve; });
  const currentHold = new Promise<void>(resolve => { releaseCurrent = resolve; });
  const current = holdExclusiveRegistrationContext(locks, registrationRequestLockName("actor-a", "request-b"), async () => {
    currentReady(); await currentHold;
  });
  await currentAcquired;
  releasePrevious();
  assert.equal(await previous, "RELEASED");
  assert.equal(await holdExclusiveRegistrationContext(locks, registrationRequestLockName("actor-a", "request-b"), async () => {}), "DUPLICATE");
  releaseCurrent();
  assert.equal(await current, "RELEASED");
});

test("request ownership conflicts do not bypass unresolved request protection", () => {
  assert.equal(decideRegistrationSubmission({ coordination: "DUPLICATE", contextId: "context-a", requestKey: "request-b",
    marker: unresolvedMarker, fingerprint: "fingerprint-a" }), "BLOCK_DUPLICATE");
  assert.equal(decideRegistrationSubmission({ coordination: "READY", contextId: "context-a", requestKey: "request-b",
    marker: unresolvedMarker, fingerprint: "fingerprint-a" }), "BLOCK_UNRESOLVED_KEY");
});
