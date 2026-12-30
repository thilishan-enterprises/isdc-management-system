import { createHash } from "node:crypto";

export const saleRegistrationPayloadVersion = 2;
export const saleRegistrationRequestKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function saleVehicleWritesEnabled(value: string | undefined) {
  return value === "true";
}

export function validateSaleRegistrationRequestKey(value: unknown): value is string {
  return typeof value === "string" && saleRegistrationRequestKeyPattern.test(value);
}

export function isSaleRegistrationReceiptConflictDetails(input: { code?: string; target?: unknown; constraint?: unknown; meta?: unknown }) {
  if (input.code === "P2002") {
    const target = input.target;
    return (Array.isArray(target) && target.includes("requestKey") && target.includes("actorId")) ||
      (typeof target === "string" && target.includes("SaleRegistrationSubmission_actorId_requestKey_key"));
  }
  if (input.code === "P2010") {
    return input.constraint === "SaleRegistrationSubmission_actorId_requestKey_key" ||
      JSON.stringify(input.meta ?? {}).includes("SaleRegistrationSubmission_actorId_requestKey_key");
  }
  return false;
}

export type SaleDriverIntent = "assign" | "suggested" | "decline";
export function parseSaleDriverIntent(value: unknown) {
  if (value === null) return { valid: true as const, supplied: false, decision: null };
  if (typeof value !== "string") return { valid: false as const, supplied: true, decision: null };
  if (value === "") return { valid: true as const, supplied: true, decision: null };
  if (value === "assign" || value === "suggested" || value === "decline") return { valid: true as const, supplied: true, decision: value as SaleDriverIntent };
  return { valid: false as const, supplied: true, decision: null };
}

export function saleRegistrationVehicleOutcome(vehicleSelected: boolean, decision: SaleDriverIntent | null, assignedAfterDecision: boolean) {
  if (vehicleSelected && decision === "decline") return { valid: false as const, association: false, linked: false };
  if (vehicleSelected && (decision === "assign" || decision === "suggested") && !assignedAfterDecision) {
    return { valid: false as const, association: false, linked: false };
  }
  return { valid: true as const, association: vehicleSelected, linked: vehicleSelected && assignedAfterDecision &&
    (decision === "assign" || decision === "suggested") };
}

export function saleRegistrationPayloadDigest(payload: unknown) {
  return createHash("sha256").update(JSON.stringify(["SALE_REGISTRATION_V2", payload]), "utf8").digest("hex");
}

export function saleRegistrationReplayDisposition(
  receipt: { payloadVersion: number; payloadDigest: string; saleId: string | null } | null,
  digest: string,
) {
  if (!receipt) return "NEW" as const;
  if (receipt.payloadVersion !== saleRegistrationPayloadVersion || receipt.payloadDigest !== digest) return "CONFLICT" as const;
  return receipt.saleId ? "COMPLETED" as const : "DELETED" as const;
}

export async function beginSaleRegistrationAttempt(input: {
  lockRequest: () => Promise<void>;
  readReceipt: () => Promise<{ payloadVersion: number; payloadDigest: string; saleId: string | null } | null>;
  digest: string;
  vehicleSelected: boolean;
  driverDecision: SaleDriverIntent | null;
  vehicleWritesEnabled: boolean;
}) {
  await input.lockRequest();
  const prior = await input.readReceipt();
  if (prior) {
    const disposition = saleRegistrationReplayDisposition(prior, input.digest);
    if (disposition === "CONFLICT") throw new Error("REGISTRATION_IDEMPOTENCY_CONFLICT");
    return disposition;
  }
  if (input.vehicleSelected && !input.vehicleWritesEnabled) throw new Error("SALE_VEHICLE_WRITES_DISABLED");
  if (input.vehicleSelected && input.driverDecision === "decline") throw new Error("VEHICLE_REQUIRES_DRIVER");
  return "NEW" as const;
}

export async function applySaleDriverDecisionOnce(
  decision: SaleDriverIntent | null,
  apply: (decision: SaleDriverIntent) => Promise<void>,
) {
  if (!decision) return false;
  await apply(decision);
  return true;
}

export async function runSaleVehicleRegistrationEffects(input: {
  decision: SaleDriverIntent | null;
  vehicleSelected: boolean;
  applyDecision: (decision: SaleDriverIntent) => Promise<void>;
  readAssignedDuty: () => Promise<boolean>;
  persistVehicle: (outcome: { valid: true; association: boolean; linked: boolean }) => Promise<void>;
}) {
  await applySaleDriverDecisionOnce(input.decision, input.applyDecision);
  if (!input.vehicleSelected) return saleRegistrationVehicleOutcome(false, input.decision, false);
  const affirmative = input.decision === "assign" || input.decision === "suggested";
  const assigned = affirmative ? await input.readAssignedDuty() : false;
  const outcome = saleRegistrationVehicleOutcome(true, input.decision, assigned);
  if (!outcome.valid) throw new Error("VEHICLE_REQUIRES_DRIVER");
  await input.persistVehicle(outcome);
  return outcome;
}

export async function finalizeSaleRegistrationAttempt(input: {
  insertReceipt: () => Promise<void>;
  retireDraft: () => Promise<void>;
}) {
  await input.insertReceipt();
  await input.retireDraft();
}

export async function runSaleRegistrationTransactionWithRetry<T>(
  runCompleteAttempt: () => Promise<T>,
  shouldRetry: (error: unknown) => boolean,
  maxAttempts = 3,
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await runCompleteAttempt();
    } catch (error) {
      if (attempt >= maxAttempts || !shouldRetry(error)) throw error;
    }
  }
}
